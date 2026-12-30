// Sell spares and Orders give one answer about a relic and its crack value. Orders and the listing
// form judge a relic listing by the sellers online or in game (core/market.ts › plan); Sell spares
// went by the sellers in game only, so with nobody in game it listed a relic at what it sold for
// lately that Orders then called better opened, at a price Reprice leaves alone. Here Sell spares
// asks the same question first, and keeps what it kept before. The crack values are the app's own,
// worked out from a made-up relic; every warframe.market call is replaced, and every price made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { h, mkt, order, seller, settings } from "./support/pass";
import { AS_LISTED, bulkPlan, sellTargets, type BulkAction, type BulkContext, type SellTarget } from "../src/lib/core/bulk";
import { indexItems, type BookOrder, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { buildModel, type Model } from "../src/lib/core/model";
import { defaultSellChoices, relicCrackFor } from "../src/lib/core/spares";
import { defaultSparesRules } from "../src/lib/core/sparesRules";
import type { Bundle } from "../src/lib/core/types";

const relic: MarketItem = { id: "z9", slug: "neo_z9_relic", gameRef: null, name: "Neo Z9 Relic", maxRank: null, subtypes: ["intact", "exceptional", "flawless", "radiant"], tags: ["relic"] };
const PART = "Example Prime Systems Blueprint";
/** Neo Z9 drops one part anyone buys, one radiant crack in ten, at `part`; a radiant one sold for `sold` lately. */
function world(sold: number, part = 200): Model {
  const rewards = (rare: number) => [{ name: PART, rarity: "Rare", chance: rare }, { name: "1200X Kuva", rarity: "Common", chance: 100 - rare }];
  return buildModel({
    observed_at: h.now / 1000 - 60,
    inventory: [{ item_id: "/Example/ExamplePrime", name: "Example Prime", category: "warframe", quantity: 1, mastered: true, image_name: null, rank: null, max_rank: null }, ...["Intact", "Radiant"].map((r) => ({ item_id: `/Relic/Z9${r}`, name: `Neo Z9 ${r}`, category: "relic", quantity: 5, mastered: false, image_name: null, rank: null, max_rank: null }))],
    catalog: [{ uniqueName: "/Example/ExamplePrime", name: "Example Prime", category: "Warframes", masterable: true, isPrime: true, components: [{ uniqueName: "/Example/Systems", name: "Systems", ducats: 45, itemCount: 1 }] }],
    relics: [
      { uniqueName: "/Relic/Z9Intact", name: "Neo Z9 Intact", vaulted: false, rewards: rewards(2) },
      { uniqueName: "/Relic/Z9Radiant", name: "Neo Z9 Radiant", vaulted: false, rewards: rewards(10) },
    ],
    prices: { prices: { [PART]: part, "Neo Z9 Relic": 5, "Neo Z9 Relic (Radiant)": sold }, max_rank_prices: {}, dump_date: "2026-11-08", trade_rate: { "Example Other Part": [4, 9, "2026-11-08"], [PART]: [4, 9, "2026-11-08"] } },
  } as unknown as Bundle);
}
const advice = { platPerDucat: 0, minPlat: 0, slowBelow: 1, squad: 1 };
const asks = (n: number, platinum: number, status: "ingame" | "online" | "offline"): BookOrder[] => Array.from({ length: n }, () => seller(platinum, "radiant")).map((o) => ({ ...o, user: { ...o.user, status } }));
const listed = (platinum: number, quantity = 2): MyOrder => order(platinum, "a", { itemId: "z9", subtype: "radiant", quantity });

/** The player's own limits: the lowest price a relic is listed at, and floors typed on Orders. */
type Limits = { minByCategory?: { relics: number }; floors?: Record<string, number> };
/** What Sell spares plans for two spare radiant copies (five held), with `mine` already listed. */
function spares(m: Model, book: BookOrder[], mine: MyOrder[] = [], limits: Limits = {}): BulkAction[] {
  const crack = relicCrackFor(m, relic.name, "radiant", 0, 1)!;
  const t = { name: relic.name, item: relic, kind: "relic", rank: null, subtype: "radiant", quantity: 2, why: "Beats a crack", crack } as unknown as SellTarget;
  const c = { model: m, index: indexItems([relic]), orders: mine, me: { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true }, books: { neo_z9_relic: book }, minPrice: 1, minShare: 0.5, floors: {}, paused: {}, sell: defaultSellChoices(), advice, platform: "pc", ...limits } as unknown as BulkContext;
  return bulkPlan(c, defaultSparesRules(), [t]);
}
const lines = (out: BulkAction[]) => out.map((a) => [a.type, "platinum" in a ? a.platinum : null, a.why]);
/** What Orders' row and the listing form say of a listing of it at `platinum` (Plan.crack), from the same order book. */
function orders(m: Model, book: BookOrder[], platinum: number, limits: Limits = {}) {
  h.it = relic;
  Object.assign(mkt, { items: [relic], advice, books: { neo_z9_relic: { at: h.now, orders: book } } });
  return mkt.planFor(m, settings({}, { minShare: 0.5, ...limits }), listed(platinum))!;
}

test("nobody in game, two sellers online far under a crack's worth: Sell spares doesn't list it, and says why", () => {
  // Sold for 50p lately and worth 20p opened. Two sellers online ask 10p; a dozen offline ask 50p.
  const m = world(50);
  assert.equal(relicCrackFor(m, relic.name, "radiant", 0, 1), 20);
  const book = [...asks(2, 10, "online"), ...asks(12, 50, "offline")];
  // Orders, on the next check of a listing at 50p: better opened, and its price stays.
  const p = orders(m, book, 50);
  assert.deepEqual([p.crack, p.change], [{ worth: 20, sells: 10, asked: false }, false]);
  const out = spares(m, book);
  assert.deepEqual(out.map((a) => a.type), ["skip"], JSON.stringify(lines(out)));
  assert.match(out[0].why, /^Goes for about 10p, no more than a radiant crack is worth \(about 20p\): kept to crack/);
  // Listed at 50p before: the plan leaves it, and says the same.
  const again = spares(m, book, [listed(50)]);
  assert.deepEqual(again.map((a) => a.type), ["skip"], JSON.stringify(lines(again)));
  assert.match(again[0].why, /^Goes for about 10p, no more than a radiant crack is worth \(about 20p\): kept to crack/);
  assert.ok(again[0].why.endsWith(AS_LISTED), again[0].why);
});

test("one seller in game above a crack's worth, two online under it: kept, as Orders says of it", () => {
  // Sold for 30p lately and worth 20p opened. One in game asks 30p, two online 15p, nine offline 30p.
  const m = world(30);
  const book = [...asks(1, 30, "ingame"), ...asks(2, 15, "online"), ...asks(9, 30, "offline")];
  assert.deepEqual(orders(m, book, 30).crack, { worth: 20, sells: 15, asked: false });
  const out = spares(m, book);
  assert.deepEqual(out.map((a) => a.type), ["skip"], JSON.stringify(lines(out)));
  assert.match(out[0].why, /^Goes for about 15p, no more than a radiant crack is worth \(about 20p\): kept to crack/);
});

test("sold for a fraction over a crack's worth: judged in whole platinum, as Orders judges it", () => {
  // Sold for 20.6p lately, a crack is worth 20.3p, and nobody sells it: it would go up at 21p.
  const m = world(20.6, 203);
  assert.equal(relicCrackFor(m, relic.name, "radiant", 0, 1), 20.3);
  assert.deepEqual(orders(m, [], 21).crack, { worth: 20.3, sells: 20, asked: false });
  const out = spares(m, []);
  assert.deepEqual(out.map((a) => a.type), ["skip"], JSON.stringify(lines(out)));
  assert.match(out[0].why, /^Goes for about 20p, no more than a radiant crack is worth \(about 20\.3p\): kept to crack/);
});

test("what Sell spares kept before, it still keeps; what sells for more than a crack is still listed, and Orders agrees", () => {
  // One seller in game asks 15p, under the 20p crack, and two online 30p: kept by the cheapest in game, as before.
  const cheap = spares(world(30), [...asks(1, 15, "ingame"), ...asks(2, 30, "online")]);
  assert.deepEqual(cheap.map((a) => a.type), ["skip"], JSON.stringify(lines(cheap)));
  assert.match(cheap[0].why, /^Goes for about 15p, no more than a radiant crack is worth/);
  // Three in game around 48p: listed at 48p, where Orders finds nothing to say or change.
  const m = world(50);
  const book = [...asks(2, 48, "ingame"), ...asks(1, 49, "ingame")];
  assert.deepEqual(lines(spares(m, book)).map(([type, platinum]) => [type, platinum]), [["create", 48]]);
  const p = orders(m, book, 48);
  assert.deepEqual([p.crack, p.change], [undefined, false]);
});

test("whatever the order book: Sell spares never lists or reprices a relic to where Orders calls it better opened", () => {
  // Every mix of none to two sellers in game, none to three online and none or nine offline, each
  // group at 10p, 25p or 50p, for a relic worth 20p opened that sold for 12p, 20.6p or 50p lately.
  const PRICES = [10, 25, 50];
  const groups = (counts: number[], status: "ingame" | "online" | "offline") => counts.flatMap((n) => (n ? PRICES.map((p) => asks(n, p, status)) : [[] as BookOrder[]]));
  const disagree: string[] = [];
  let made = 0;
  for (const sold of [12, 20.6, 50]) {
    const m = world(sold);
    for (const inGame of groups([0, 1, 2], "ingame"))
      for (const online of groups([0, 1, 2, 3], "online"))
        for (const offline of groups([0, 9], "offline")) {
          const book = [...inGame, ...online, ...offline];
          for (const mine of [[], [listed(60)]]) {
            const a = spares(m, book, mine)[0];
            if (a?.type !== "create" && a?.type !== "update") continue;
            made++;
            const crack = orders(m, book, a.platinum).crack;
            if (crack) disagree.push(`sold ${sold}p; ${book.map((o) => `${o.user.status} ${o.platinum}p`).join(", ") || "no sellers"}: ${a.type} at ${a.platinum}p, Orders: sells for ${crack.sells}p`);
          }
        }
  }
  assert.ok(made > 100, `${made} listings made`);
  assert.deepEqual(disagree.slice(0, 5), [], `${disagree.length} of ${made}`);
});

// A listing already up that only the sellers online keep to crack: the plan moved it before (to the
// spare count, at a price no lower than the floor and minimum). Its price no longer follows what it
// sold for lately; the rest of that still holds.
const KEPT = /^Goes for about (\d+)p, no more than a radiant crack is worth \(about [\d.]+p\): kept to crack/;
const changes = (out: BulkAction[]) => out.map((a) => (a.type === "update" ? [a.type, a.quantity, a.platinum, a.priceWhy] : [a.type]));

test("a listing of more copies than are spare, kept to crack by the sellers online: still lowered to the spare count, its price kept", () => {
  // Five held and two spare; four are listed at 50p. Nobody in game, two online at 10p, twelve offline at 50p.
  const book = [...asks(2, 10, "online"), ...asks(12, 50, "offline")];
  const out = spares(world(50), book, [listed(50, 4)]);
  assert.deepEqual(changes(out), [["update", 2, 50, "price kept"]], JSON.stringify(lines(out)));
  assert.match(out[0].why, KEPT);
  assert.ok(out[0].why.endsWith("lowered to the 2 spare"), out[0].why);
  // Sold for 20.6p with a crack worth 20.3p and nobody selling it: four listed at 21p come down to two.
  const whole = spares(world(20.6, 203), [], [listed(21, 4)]);
  assert.deepEqual(changes(whole), [["update", 2, 21, "price kept"]], JSON.stringify(lines(whole)));
  assert.match(whole[0].why, KEPT);
  // Fewer listed than are spare: none is added to a listing that is better opened.
  const fewer = spares(world(50), book, [listed(50, 1)]);
  assert.deepEqual(changes(fewer), [["skip"]], JSON.stringify(lines(fewer)));
  assert.ok(fewer[0].why.endsWith(AS_LISTED), fewer[0].why);
});

test("the keep number, through the real targets: Relics keep 3 of 5 held, so a listing of 4 comes down to 2", () => {
  const m = world(50);
  const rules = defaultSparesRules();
  Object.assign(rules.relics, { on: true, keep: 3 });
  const sell = { ...defaultSellChoices(), relicsWorthSelling: true };
  const index = indexItems([relic]);
  const targets = sellTargets(m, rules, advice, index, sell).filter((t) => t.subtype === "radiant");
  assert.deepEqual(targets.map((t) => [t.quantity, t.crack]), [[2, 20]]);
  const book = [...asks(2, 10, "online"), ...asks(12, 50, "offline")];
  const c = { model: m, index, orders: [listed(50, 4)], me: { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true }, books: { neo_z9_relic: book }, minPrice: 1, minShare: 0.5, floors: {}, paused: {}, sell, advice, platform: "pc" } as unknown as BulkContext;
  const out = bulkPlan(c, rules, targets);
  assert.deepEqual(changes(out), [["update", 2, 50, "price kept"]], JSON.stringify(lines(out)));
});

test("a listing under the minimum or its floor, kept to crack by the sellers online: raised to them, as Reprice raises it", () => {
  // The issue's order book; two are listed at 3p, under a 5p minimum.
  const m = world(50);
  const book = [...asks(2, 10, "online"), ...asks(12, 50, "offline")];
  const min = { minByCategory: { relics: 5 } };
  const p = orders(m, book, 3, min);
  assert.deepEqual([p.crack, p.reason, p.target], [{ worth: 20, sells: 10, asked: false }, "floor", 5]);
  const out = spares(m, book, [listed(3)], min);
  assert.deepEqual(changes(out), [["update", 2, 5, "raised to your 5p relic minimum"]], JSON.stringify(lines(out)));
  assert.match(out[0].why, KEPT);
  // Raised, Orders finds nothing left to change.
  assert.equal(orders(m, book, 5, min).change, false);
  // A floor of 8p typed for this listing on Orders, above the minimum: raised to that.
  const floors = { ...min, floors: { "z9||radiant": 8 } };
  assert.deepEqual([orders(m, book, 3, floors).reason, orders(m, book, 3, floors).target], ["floor", 8]);
  const held = spares(m, book, [listed(3, 4)], floors);
  assert.deepEqual(changes(held), [["update", 2, 8, "raised to your floor"]], JSON.stringify(lines(held)));
  // At its floor and minimum already, with no more copies than are spare: left as listed.
  const steady = spares(m, book, [listed(8)], floors);
  assert.deepEqual(changes(steady), [["skip"]], JSON.stringify(lines(steady)));
});

test("whatever the order book: a listing that is better opened only moves to where Reprice would put it, never to more copies", () => {
  // The order books of the test above; four copies listed at 3p, under a 5p minimum, two of them spare.
  const PRICES = [10, 25, 50];
  const groups = (counts: number[], status: "ingame" | "online" | "offline") => counts.flatMap((n) => (n ? PRICES.map((p) => asks(n, p, status)) : [[] as BookOrder[]]));
  const min = { minByCategory: { relics: 5 } };
  const wrong: string[] = [];
  let moved = 0;
  for (const sold of [12, 20.6, 50]) {
    const m = world(sold);
    for (const inGame of groups([0, 1, 2], "ingame"))
      for (const online of groups([0, 1, 2, 3], "online"))
        for (const offline of groups([0, 9], "offline")) {
          const book = [...inGame, ...online, ...offline];
          const p = orders(m, book, 3, min);
          if (!p.crack) continue;
          const a = spares(m, book, [listed(3, 4)], min)[0];
          if (a?.type !== "update") continue;
          moved++;
          if (a.platinum !== p.target || a.quantity !== 2) wrong.push(`sold ${sold}p; ${book.map((o) => `${o.user.status} ${o.platinum}p`).join(", ") || "no sellers"}: ${a.quantity} at ${a.platinum}p, Orders: ${p.target}p`);
        }
  }
  assert.ok(moved > 50, `${moved} listings moved`);
  assert.deepEqual(wrong.slice(0, 5), [], `${wrong.length} of ${moved}`);
});
