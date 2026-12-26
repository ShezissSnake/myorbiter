// What opening a relic is worth is never shown by a price nobody paid: a reward whose daily price is
// only what sellers ask (none or too few sold that day) counts at its ducats on every page, and the
// relic says so. Selling doesn't go by that lower value: Sell spares, the last check, Reprice and the
// listing form decide as if the reward sold for what sellers ask, so a part that only had no sale that
// day never gets its relic sold; where the two disagree the relic is kept, and the reason names the
// reward. A guess never lifts a price. Made-up items and prices; every warframe.market call is replaced.
import { test } from "node:test";
import assert from "node:assert/strict";
import { h, logText, mkt, order, seller, settings } from "./support/pass";
import { radiantRows } from "../src/lib/core/advice";
import { bulkPlan, sellTargets, type BulkContext, type SellTarget } from "../src/lib/core/bulk";
import { crackValue } from "../src/lib/core/crack";
import * as words from "../src/lib/core/crackWords";
import { indexItems, type BookOrder, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { buildModel, type Model } from "../src/lib/core/model";
import * as spares from "../src/lib/core/spares";
import { defaultSellChoices, relicCrackFor, spareRows, type SpareRow } from "../src/lib/core/spares";
import { relicRows, rewardPlat, squadRelics } from "../src/lib/core/views";
import { defaultSparesRules } from "../src/lib/core/sparesRules";
import { unchangedWhy } from "../src/lib/core/willSet";
import type { Bundle } from "../src/lib/core/types";

const relic: MarketItem = { id: "z9", slug: "neo_z9_relic", gameRef: null, name: "Neo Z9 Relic", maxRank: null, subtypes: ["intact", "exceptional", "flawless", "radiant"], tags: ["relic"] };
const RARE = "Example Prime Systems Blueprint";
const COMMON = "Example Prime Chassis Blueprint";
const RATE = 0.1;
const DAY = "2026-11-08";
type Count = [number, number, string] | null;
/** Neo Z9 drops a rare part (100 ducats, 2% intact, 10% radiant) at `ask` and a common one (15 ducats) at 4p. `count`: the rare one's trade count. */
function world({ ask = 5000, count = [0.1, 9, "2026-11-02"] as Count, common = [6, 9, DAY] as Count, commonPrice = 4, date = DAY as string | null, sold = { intact: 7, radiant: 12 } } = {}): Model {
  const rewards = (rare: number) => [{ name: RARE, rarity: "Rare", chance: rare }, { name: COMMON, rarity: "Common", chance: 100 - rare }];
  return buildModel({
    observed_at: h.now / 1000 - 60,
    inventory: [
      { item_id: "/Example/ExamplePrime", name: "Example Prime", category: "warframe", quantity: 1, mastered: true, image_name: null, rank: null, max_rank: null },
      ...["Intact", "Radiant"].map((r) => ({ item_id: `/Relic/Z9${r}`, name: `Neo Z9 ${r}`, category: "relic", quantity: 5, mastered: false, image_name: null, rank: null, max_rank: null })),
    ],
    catalog: [{ uniqueName: "/Example/ExamplePrime", name: "Example Prime", category: "Warframes", masterable: true, isPrime: true, components: [{ uniqueName: "/Example/Systems", name: "Systems", ducats: 100, itemCount: 1 }, { uniqueName: "/Example/Chassis", name: "Chassis", ducats: 15, itemCount: 1 }] }],
    relics: [
      { uniqueName: "/Relic/Z9Intact", name: "Neo Z9 Intact", vaulted: false, rewards: rewards(2) },
      { uniqueName: "/Relic/Z9Radiant", name: "Neo Z9 Radiant", vaulted: false, rewards: rewards(10) },
    ],
    prices: {
      prices: { [RARE]: ask, [COMMON]: commonPrice, "Neo Z9 Relic": sold.intact, "Neo Z9 Relic (Radiant)": sold.radiant },
      max_rank_prices: {},
      ...(date ? { dump_date: date } : {}),
      trade_rate: { "Example Other Part": [4, 9, DAY], ...(count ? { [RARE]: count } : {}), ...(common ? { [COMMON]: common } : {}) },
    },
  } as unknown as Bundle);
}
/** Its Radiant listing at `price`, with these sellers, repriced by hand. */
async function pass(m: Model, s: ReturnType<typeof settings>, price: number, book: BookOrder[]) {
  Object.assign(h, { it: relic, sent: [], mine: [order(price, "a", { itemId: "z9", subtype: "radiant" })], book });
  Object.assign(mkt, { advice: { platPerDucat: RATE, minPlat: 0, slowBelow: 1, squad: 1 }, rules: s, books: {} });
  await mkt.reprice(m, s, false);
  await mkt.reprice(m, s, true);
}
const row = (m: Model) => relicRows(m, { platPerDucat: RATE })[0];
// At its ducats the rare part is 10p: 0.02 * 10 + 0.98 * 4, and so on.
const HONEST = { intact: 4.1, radiant: 4.6, radshare: 6.1 };

test("a silly ask nobody paid: Relics, Home, the hover card, Current fissure and the Planner count the reward at its ducats", () => {
  for (const [why, count] of [["last sold days before", [0.1, 9, "2026-11-02"]], ["never seen selling", null], ["two sold, under a sale price's three", [2, 1, DAY]]] as [string, Count][]) {
    const m = world({ count });
    const r = row(m);
    assert.deepEqual([r.evIntact, r.evRadiant], [HONEST.intact, HONEST.radiant], why);
    assert.deepEqual([crackValue(r, 1).v, crackValue(r, 4).v], [HONEST.radiant, HONEST.radshare], why);
    assert.equal(squadRelics(m, ["/Relic/Z9Radiant"], RATE)[0].ev, HONEST.radiant, why);
    const plan = radiantRows(m, { squad: 4, metric: "plat", platPerDucat: RATE })[0];
    assert.equal(Math.round(plan.radiant! * 10) / 10, HONEST.radshare, why);
  }
});

test("whatever sellers ask, the value stays the same", () => {
  assert.deepEqual([40, 400, 40_000].map((ask) => row(world({ ask })).evRadiant), [HONEST.radiant, HONEST.radiant, HONEST.radiant]);
});

test("what sells goes by the reward at what sellers ask", () => {
  const m = world({ ask: 380 });
  assert.deepEqual([relicCrackFor(m, relic.name, null, RATE), relicCrackFor(m, relic.name, "radiant", RATE)], [11.5, 41.6]);
  assert.equal(relicCrackFor(m, RARE, null, RATE), null, "not a relic");
});

/** A Radiant relic that sells at 20p, worth 45p opened with its rare part at the 380p sellers ask and 8p with it at its ducats. */
const split = (o: Parameters<typeof world>[0] = {}) => world({ ask: 380, commonPrice: 7.8, sold: { intact: 20, radiant: 20 }, ...o });
const SOLD: Count = [4, 9, DAY];
const advice = { platPerDucat: RATE, minPlat: 0, slowBelow: 1, squad: 1 };
const radiantRow = (m: Model, relics = {}) => spareRows(m, indexItems([relic]), defaultSellChoices(), RATE, 1, new Map(), relics).find((r) => r.kind === "relic" && r.subtype === "radiant")!;
const context = (m: Model, book: BookOrder[], orders: MyOrder[] = []) => ({ model: m, index: indexItems([relic]), orders, me: { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true }, books: { neo_z9_relic: book }, minPrice: 1, minShare: 0, floors: {}, paused: {}, sell: defaultSellChoices(), advice, platform: "pc" }) as unknown as BulkContext;
const sellersAt = (p: number) => [seller(p, "radiant"), seller(p, "radiant"), seller(p + 1, "radiant")];
const only = () => {
  const r = defaultSparesRules();
  r.relics.on = true;
  Object.assign(r.relics, { vaulted: true, newest: true, needed: true });
  return r;
};

test("sells at 20p, worth 45p at the ask and 8p at its ducats: never put up for sale by itself, and the page says why", () => {
  const m = split();
  assert.equal(row(m).evRadiant, 8, "what the pages show");
  assert.equal(relicCrackFor(m, relic.name, "radiant", RATE), 45);
  const r = radiantRow(m);
  assert.deepEqual([r.keep, r.spare, r.relicHold], [5, 0, ["crack"]]);
  assert.equal(r.why, `Depends on what ${RARE} really sells for (a radiant crack is worth about 8p, or 45p at what sellers ask; the relic sells for 20p): kept`);
  // Sell spares' own list has none of it, and its plan makes no listing.
  const c = context(m, sellersAt(20));
  const targets = sellTargets(m, only(), advice, c.index, c.sell);
  assert.deepEqual(targets.filter((t) => t.name === relic.name && t.subtype === "radiant" && !t.hold), []);
  // A target that got that far (it sold for more lately) is judged by what sellers in game ask.
  const t = { name: relic.name, item: relic, kind: "relic", rank: null, subtype: "radiant", quantity: 2, why: "Beats a crack", crack: r.crack, crackGuess: r.crackGuess } as unknown as SellTarget;
  const [line, ...rest] = bulkPlan(c, only(), [t]);
  assert.deepEqual([line.type, rest.length], ["skip", 0]);
  assert.match(line.why, new RegExp(`^Goes for about 20p: depends on what ${RARE} really sells for \\(a radiant crack is worth about 8p, or 45p at what sellers ask\\): kept`));
});

test("the same relic already listed: Reprice leaves its price, and Orders and the form say what it depends on", async () => {
  const m = split();
  const s = settings({});
  for (const price of [15, 20, 30]) {
    await pass(m, s, price, sellersAt(20));
    assert.deepEqual(h.sent, [], `listed at ${price}p`);
    const p = mkt.planFor(m, s, h.mine[0])!;
    assert.deepEqual([p.target, p.change, p.reason], [price, false, "crack"]);
    assert.equal(words.crackFigures(p.crack!, 1), `Worth about 8p opened, sells for about 20p. Which is better depends on what ${RARE} really sells for. If for little, the relic is better listed than opened. If at what sellers ask, it's worth about 45p opened`);
    const u = unchangedWhy(p, price);
    assert.deepEqual([u.word, u.known], ["depends on a guess", false]);
    assert.match(u.title, new RegExp(`depends on what ${RARE} really sells for`));
    const r = await mkt.reprice(m, s, false);
    assert.deepEqual([r?.off, r?.opened], [0, 1]);
    assert.equal(mkt.log[0].text, "Prices checked: nothing to change; 1 relic listing is kept at its price: whether it is better opened rests on a guess");
  }
});

test("selling decides as if the reward sold at its ask: nothing more offered, no price set lower", async () => {
  let moves = 0;
  for (const ask of [60, 200, 380, 5000])
    for (const sells of [5, 9, 20, 44, 46, 60]) {
      const o = { ask, sold: { intact: sells, radiant: sells } };
      const guess: Model = split(o);
      const sold: Model = split({ ...o, count: SOLD });
      const at = `asks ${ask}p, sells at ${sells}p`;
      const a: SpareRow = radiantRow(guess);
      const b: SpareRow = radiantRow(sold);
      assert.deepEqual([a.keep, a.spare, a.crack, a.relicHold], [b.keep, b.spare, b.crack, b.relicHold], at);
      const s = settings({});
      // Sell spares' plan for one that got that far, and its last check: the same line, at the same price.
      const line = (m: Model, r: SpareRow, book: BookOrder[]) => {
        const t = { name: relic.name, item: relic, kind: "relic", rank: null, subtype: "radiant", quantity: 2, why: "Beats a crack", crack: r.crack, crackGuess: r.crackGuess } as unknown as SellTarget;
        return bulkPlan(context(m, book), only(), [t]).map((x) => [x.type, "price" in x ? x.price : null]);
      };
      for (const book of [sellersAt(sells), sellersAt(12), []]) assert.deepEqual(line(guess, a, book), line(sold, b, book), at);
      for (const book of [sellersAt(sells), sellersAt(12), []])
        for (const price of [6, 20, 45, 100]) {
          await pass(sold, s, price, book);
          const was = h.sent[0]?.[1] ?? price;
          moves += h.sent.length;
          await pass(guess, s, price, book);
          const is = h.sent[0]?.[1] ?? price;
          // The same price, but for a raise the guess alone would make: then it stays as listed.
          if (is !== was) assert.deepEqual([is >= price, is < was, was > price], [true, true, true], `${at}, listed at ${price}p: ${is}p, not ${was}p`);
        }
    }
  assert.ok(moves > 10, `prices did move: ${moves}`);
});

test("a guess never lifts a price; what else moves one still does", async () => {
  // Sells for 60p, one seller at 30p, the next at 48p: a raise stops at the cheapest, unless a crack is worth more.
  const book = [seller(30, "radiant"), seller(48, "radiant"), seller(48, "radiant")];
  const s = settings({});
  const o = { sold: { intact: 60, radiant: 60 } };
  await pass(split({ ...o, count: SOLD }), s, 30, book);
  assert.deepEqual(h.sent, [["a", 46]], "the part sold: over its 45p crack value");
  await pass(split(o), s, 30, book);
  assert.deepEqual(h.sent, [], logText());
  // It sells for more than either crack value, so the log says nothing of opening it.
  const kept = "Prices checked: nothing to change; 1 relic listing is kept at its price: only a reward's guessed price would raise it";
  assert.deepEqual(mkt.log.slice(0, 2).map((l) => l.text), [kept, kept], "Check prices and Reprice");
  const p = mkt.planFor(split(o), s, h.mine[0])!;
  assert.deepEqual([p.target, p.change, p.heldByGuess, unchangedWhy(p, 30).word], [30, false, true, "depends on a guess"]);
  assert.ok(p.floor <= 30, `the form names no floor over it: ${p.floor}`);
  await pass(split({ ...o, count: SOLD }), s, 100, book);
  const down = h.sent;
  await pass(split(o), s, 100, book);
  assert.deepEqual([h.sent, down], [[["a", 48]], [["a", 48]]], "down to the market, over the crack value, as if it sold");
  // Its own floor still lifts it.
  await pass(split(o), settings({}, { floors: { "z9||radiant": 35 } }), 30, book);
  assert.deepEqual(h.sent, [["a", 35]], logText());
});

test("relics worth more cracked may go too: it goes, as before, and still says what it depends on", () => {
  const r = radiantRow(split(), { crackToo: true });
  assert.equal(r.keep, 0);
  assert.match(r.why, new RegExp(`^Depends on what ${RARE} really sells for .*: sold anyway`));
});

test("both values agree: Sell spares says the one the pages show, and that a price is a guess", () => {
  const kept = radiantRow(split({ sold: { intact: 5, radiant: 5 } }));
  assert.equal(kept.keep, 5);
  assert.match(kept.why, /^Worth more cracked: about 8p .*5p sold; one reward's price is a guess$/);
  const goes = radiantRow(split({ sold: { intact: 60, radiant: 60 } }));
  assert.equal(goes.keep, 0);
  assert.match(goes.why, /^Sells for more than a radiant crack is worth \(about 8p, 60p sold; one reward's price is a guess\)$/);
});

test("no dates in the trade counts, as in the demo: every value, reason and price as if it sold", async () => {
  const [undated, sold] = [split({ date: null }), split({ count: SOLD })];
  assert.deepEqual(radiantRow(undated), radiantRow(sold));
  assert.equal(row(undated).evRadiant, 45);
  assert.equal(row(undated).byRefinement.Radiant!.asked, undefined);
});

test("several guesses are named, two and then how many more", () => {
  const say = (names: string[]) => words.dependsWords({ worth: 1, names });
  assert.equal(say(["A", "B"]), "depends on what A and B really sell for");
  assert.equal(say(["A", "B", "C", "D"]), "depends on what A, B and 2 more really sell for");
});

test("a price that sold, or that the file can't tell of, counts in full, with nothing said", () => {
  for (const o of [{ count: [4, 9, DAY] as Count }, { date: null }]) {
    const m = world({ ...o, ask: 50 });
    assert.equal(row(m).evRadiant, 8.6);
    assert.deepEqual(row(m).guesses, []);
  }
  // Its ducats beat what sellers ask: it counted at them before too, so nothing is a guess.
  assert.deepEqual(row(world({ ask: 8 })).guesses, []);
});

test("the player is told which reward, what sellers ask and what it counts at", () => {
  const m = world();
  assert.deepEqual(row(m).guesses, [{ name: RARE, price: 5000, counts: 10 }]);
  assert.equal(words.guessShort(row(m).guesses), "one reward's price is a guess");
  assert.equal(words.leansWords(row(m).guesses), `One reward's price is a guess: sellers ask 5000p for ${RARE}, but none or too few sold that day, so it counts at its ducats, 10p at your rate`);
  const both = row(world({ common: null })).guesses;
  assert.equal(words.leansWords(both), `2 rewards' prices are guesses, as none or too few sold that day: each counts at its ducats at your rate, if it has any, not at what sellers ask (${RARE} 5000p, ${COMMON} 4p)`);
  assert.match(words.leansWords([{ name: "Example Item", price: 5, counts: 0 }]), /so it counts for nothing$/);
  assert.deepEqual(spares.crackLeansOn(m, relic.name, RATE), row(m).guesses);
  assert.equal(spares.crackLeansOn(m, RARE, RATE), null, "not a relic");
  assert.deepEqual(radiantRows(m, { squad: 1, metric: "ducats", platPerDucat: RATE })[0].guesses, [], "ranked by ducats, no price counts");
});

test("a card's own price is still its price", () => {
  assert.equal(rewardPlat(world({ ask: 50 }), RARE, RATE), 50);
});
