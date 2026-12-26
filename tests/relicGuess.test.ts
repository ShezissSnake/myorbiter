// What opening a relic is worth never follows a price nobody paid: a reward whose daily price is only
// what sellers ask (none or too few sold that day) counts at its ducats, in the one value Relics,
// Home, the Planner, Current fissure, Sell spares and Orders all use, and the relic says so. Made-up
// items and prices; every warframe.market call is replaced.
import { test } from "node:test";
import assert from "node:assert/strict";
import { h, mkt, order, seller, settings } from "./support/pass";
import { radiantRows } from "../src/lib/core/advice";
import { bulkPlan, type BulkContext, type SellTarget } from "../src/lib/core/bulk";
import { crackValue } from "../src/lib/core/crack";
import * as words from "../src/lib/core/crackWords";
import { indexItems, type MarketItem } from "../src/lib/core/market";
import { buildModel, type Model } from "../src/lib/core/model";
import * as spares from "../src/lib/core/spares";
import { defaultSellChoices, relicCrackFor, spareRows } from "../src/lib/core/spares";
import { relicRows, rewardPlat, squadRelics } from "../src/lib/core/views";
import { defaultSparesRules } from "../src/lib/core/sparesRules";
import type { Bundle } from "../src/lib/core/types";

const relic: MarketItem = { id: "z9", slug: "neo_z9_relic", gameRef: null, name: "Neo Z9 Relic", maxRank: null, subtypes: ["intact", "exceptional", "flawless", "radiant"], tags: ["relic"] };
const RARE = "Example Prime Systems Blueprint";
const COMMON = "Example Prime Chassis Blueprint";
const RATE = 0.1;
const DAY = "2026-11-08";
type Count = [number, number, string] | null;
/** Neo Z9 drops a rare part (100 ducats, 2% intact, 10% radiant) at `ask` and a common one (15 ducats) at 4p. `count`: the rare one's trade count. */
function world({ ask = 5000, count = [0.1, 9, "2026-11-02"] as Count, common = [6, 9, DAY] as Count, date = DAY as string | null, sold = { intact: 7, radiant: 12 } } = {}): Model {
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
      prices: { [RARE]: ask, [COMMON]: 4, "Neo Z9 Relic": sold.intact, "Neo Z9 Relic (Radiant)": sold.radiant },
      max_rank_prices: {},
      ...(date ? { dump_date: date } : {}),
      trade_rate: { "Example Other Part": [4, 9, DAY], ...(count ? { [RARE]: count } : {}), ...(common ? { [COMMON]: common } : {}) },
    },
  } as unknown as Bundle);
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

test("Orders and the listing form hold a listing against the same value", () => {
  const m = world();
  assert.deepEqual([relicCrackFor(m, relic.name, null, RATE), relicCrackFor(m, relic.name, "radiant", RATE), relicCrackFor(m, relic.name, "radiant", RATE, 4)], [HONEST.intact, HONEST.radiant, HONEST.radshare]);
});

test("Sell spares no longer keeps a relic for a price nobody paid, and says that a price is a guess", () => {
  const rows = spareRows(world(), indexItems([relic]), defaultSellChoices(), RATE, 1).filter((r) => r.kind === "relic");
  assert.deepEqual(rows.map((r) => [r.subtype ?? "intact", r.keep, r.crack]), [["intact", 0, 4.1], ["radiant", 0, 4.6]]);
  for (const r of rows) assert.match(r.why, /; one reward's price is a guess\)$/);
});

test("Sell spares still keeps one worth more opened at its ducats, and the plan's line says that a price is a guess", () => {
  const rows = spareRows(world({ sold: { intact: 3, radiant: 4 } }), indexItems([relic]), defaultSellChoices(), RATE, 1).filter((r) => r.kind === "relic");
  assert.deepEqual(rows.map((r) => r.relicHold), [["crack"], ["crack"]]);
  for (const r of rows) assert.match(r.why, /^Worth more cracked: about 4\.\dp .*; one reward's price is a guess$/);
});

test("the plan's line for a relic kept to open says that a price is a guess", () => {
  const t = { name: relic.name, item: relic, kind: "relic", rank: null, subtype: "radiant", quantity: 2, why: "Beats a crack", crack: 4.6, crackGuess: "one reward's price is a guess" } as unknown as SellTarget;
  const c = { model: world(), index: indexItems([relic]), orders: [], me: { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true }, books: { neo_z9_relic: [seller(4, "radiant"), seller(4, "radiant")] }, minPrice: 1, minShare: 0, floors: {}, paused: {}, sell: defaultSellChoices(), advice: { platPerDucat: RATE, minPlat: 0, slowBelow: 1, squad: 1 }, platform: "pc" } as unknown as BulkContext;
  const [line] = bulkPlan(c, defaultSparesRules(), [t]);
  assert.equal(line.type, "skip");
  assert.match(line.why, /^Goes for about 4p, no more than a radiant crack is worth \(about 4\.6p; one reward's price is a guess\): kept to crack/);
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

test("Reprice follows the market for a relic that only a guess made better opened", async () => {
  h.it = relic;
  h.sent = [];
  h.mine = [order(30, "a", { itemId: "z9", subtype: "radiant" })];
  h.book = [seller(12, "radiant"), seller(12, "radiant"), seller(13, "radiant")];
  const s = settings({});
  Object.assign(mkt, { advice: { platPerDucat: RATE, minPlat: 0, slowBelow: 1, squad: 1 }, rules: s, books: {}, items: [relic] });
  const m = world();
  await mkt.reprice(m, s, false);
  const p = mkt.planFor(m, s, h.mine[0]);
  assert.equal(p?.crack, undefined);
  assert.ok(p!.target > HONEST.radiant && p!.target <= 13, `${p!.target}`);
});
