// A relic worth more opened than it sells for. Its crack value is no price anyone pays, so nothing
// lists it or raises it there: Reprice leaves its price alone (up and down), the listing form starts
// at what sellers ask, and Sell spares keeps it. A floor typed on the listing and the minimum price
// still lift it. The crack values are the app's own, worked out from a made-up relic at Intact and
// Radiant, solo and in a radshare. Every warframe.market call is replaced, and every price made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { h, mkt, order, seller, settings, timedPass, logText } from "./support/pass";
import { market, type MarketSettings } from "../src/lib/backend";
import { bulkPlan, type BulkContext, type SellTarget } from "../src/lib/core/bulk";
import { indexItems, type BookOrder, type MarketItem } from "../src/lib/core/market";
import { buildModel, type Model } from "../src/lib/core/model";
import { crackAdvice, crackFigures, leansWords } from "../src/lib/core/crackWords";
import { crackLeansOn, defaultSellChoices, relicCrackFor } from "../src/lib/core/spares";
import { defaultSparesRules } from "../src/lib/core/sparesRules";
import type { Bundle } from "../src/lib/core/types";

const relic: MarketItem = { id: "z9", slug: "neo_z9_relic", gameRef: null, name: "Neo Z9 Relic", maxRank: null, subtypes: ["intact", "exceptional", "flawless", "radiant"], tags: ["relic"] };
const PART = "Example Prime Systems Blueprint";
/** Neo Z9 drops one part anyone buys, at `part` (`asked`: none sold that day); it sells for `sold` (null: not known). */
function world({ part = 436.2, asked = false, sold = { intact: 5, radiant: 20 } as { intact: number; radiant: number } | null } = {}): Model {
  const rewards = (rare: number) => [{ name: PART, rarity: "Rare", chance: rare }, { name: "1200X Kuva", rarity: "Common", chance: 100 - rare }];
  return buildModel({
    observed_at: h.now / 1000 - 60,
    inventory: [{ item_id: "/Example/ExamplePrime", name: "Example Prime", category: "warframe", quantity: 1, mastered: true, image_name: null, rank: null, max_rank: null }, ...["Intact", "Radiant"].map((r) => ({ item_id: `/Relic/Z9${r}`, name: `Neo Z9 ${r}`, category: "relic", quantity: 5, mastered: false, image_name: null, rank: null, max_rank: null }))],
    catalog: [{ uniqueName: "/Example/ExamplePrime", name: "Example Prime", category: "Warframes", masterable: true, isPrime: true, components: [{ uniqueName: "/Example/Systems", name: "Systems", ducats: 45, itemCount: 1 }] }],
    relics: [
      { uniqueName: "/Relic/Z9Intact", name: "Neo Z9 Intact", vaulted: false, rewards: rewards(2) },
      { uniqueName: "/Relic/Z9Radiant", name: "Neo Z9 Radiant", vaulted: false, rewards: rewards(10) },
    ],
    prices: { prices: { [PART]: part, ...(sold ? { "Neo Z9 Relic": sold.intact, "Neo Z9 Relic (Radiant)": sold.radiant } : {}) }, max_rank_prices: {}, dump_date: "2026-11-08", trade_rate: { "Example Other Part": [4, 9, "2026-11-08"], [PART]: [asked ? 0.1 : 4, 9, asked ? "2026-11-02" : "2026-11-08"] } },
  } as unknown as Bundle);
}
type Kind = { subtype: "intact" | "radiant"; squad: 1 | 4; crack: number; asks: number };
const KINDS: Kind[] = [
  { subtype: "radiant", squad: 4, crack: 150, asks: 20 },
  { subtype: "radiant", squad: 1, crack: 43.6, asks: 20 },
  { subtype: "intact", squad: 4, crack: 33.9, asks: 5 },
  { subtype: "intact", squad: 1, crack: 8.7, asks: 5 },
];
const named = (k: Kind) => `${k.subtype}, ${k.squad > 1 ? "in a radshare" : "solo"}`;
const adviceFor = (squad: number) => ({ platPerDucat: 0, minPlat: 0, slowBelow: 1, squad });
const at = (platinum: number, k: Kind, id = "a") => order(platinum, id, { itemId: "z9", subtype: k.subtype });
/** Prices checked, then Reprice pressed, as on Orders; or a pass on the timer. */
async function reprice(m: Model, s: MarketSettings, k: Kind, timed: boolean) {
  mkt.advice = adviceFor(k.squad);
  mkt.rules = s;
  h.it = relic;
  h.sent = [];
  if (timed) return timedPass(s, m);
  mkt.books = {};
  await mkt.reprice(m, s, false);
  await mkt.reprice(m, s, true);
}
const sellersAt = (p: number, k: Kind): BookOrder[] => [seller(p, k.subtype), seller(p, k.subtype), seller(p + 1, k.subtype)];

for (const k of KINDS)
  test(`${named(k)}: worth ${k.crack}p opened and sold at ${k.asks}p, a listing keeps its price, on the timer and by hand`, async () => {
    const m = world();
    assert.equal(relicCrackFor(m, relic.name, k.subtype, 0, k.squad), k.crack);
    h.book = sellersAt(k.asks, k);
    // At the market price, just above its crack value (put there before), and far above both.
    for (const price of [k.asks, Math.floor(k.crack) + 1, 400])
      for (const timed of [true, false]) {
        h.mine = [at(price, k)];
        await reprice(m, settings({}), k, timed);
        assert.deepEqual(h.sent, [], `listed at ${price}p, ${timed ? "timer" : "by hand"}: ${logText()}`);
      }
  });

test("nobody in game, or nothing known of what it sells for: never raised to its crack value either", async () => {
  const k = KINDS[0];
  h.mine = [at(20, k)];
  h.book = sellersAt(20, k).map((o) => ({ ...o, user: { ...o.user, status: "offline" } }));
  await reprice(world(), settings({}), k, true);
  assert.deepEqual(h.sent, [], logText());
  h.book = [];
  await reprice(world({ sold: null }), settings({}), k, true);
  assert.deepEqual(h.sent, [], logText());
});

test("a floor typed on the listing and the minimum price still lift it, to that and no further", async () => {
  const k = KINDS[0];
  h.book = sellersAt(20, k);
  h.mine = [at(20, k)];
  await reprice(world(), settings({}, { floors: { "z9||radiant": 30 } }), k, true);
  assert.deepEqual(h.sent, [["a", 30]], logText());
  h.mine = [at(5, k)];
  await reprice(world(), settings({}, { minByCategory: { relics: 12 } }), k, true);
  assert.deepEqual(h.sent, [["a", 12]], logText());
  // A share of the market price is no floor the player typed: nothing moves by itself.
  h.mine = [at(5, k)];
  await reprice(world(), settings({}, { minShare: 0.8 }), k, true);
  assert.deepEqual(h.sent, [], logText());
});

test("worth less opened than it sells for: repriced to the market, and never left at or under its crack value", async () => {
  const k = KINDS[1]; // Radiant, solo: 43.6p
  const m = world({ sold: { intact: 5, radiant: 50 } });
  h.book = sellersAt(48, k);
  h.mine = [at(60, k)];
  await reprice(m, settings({}), k, true);
  assert.deepEqual(h.sent, [["a", 48]], logText());
  // One cheap seller at 30p, the next at 48p: a raise stops at the cheapest, but not under 44p.
  h.book = [seller(30, "radiant"), seller(48, "radiant"), seller(48, "radiant")];
  h.mine = [at(30, k)];
  await reprice(m, settings({}), k, true);
  assert.deepEqual(h.sent, [["a", 44]], logText());
});

test("'Relics worth more cracked too' follows the market on a PC; a console, with no Sell spares, keeps the price", async () => {
  const k = KINDS[0];
  const spares = defaultSparesRules();
  Object.assign(spares.relics, { on: true, crackToo: true });
  h.book = sellersAt(20, k);
  for (const [platform, sent] of [["pc", [["a", 20]]], ["xbox", []]] as const) {
    h.mine = [at(25, k)];
    await reprice(world(), settings({}, { platform, spares }), k, false);
    assert.deepEqual(h.sent, sent, `${platform}: ${logText()}`);
  }
});

/** The listing form opened for `k` and its button pressed: the price it starts at, what it sends, and what it says. */
async function formAt(m: Model, k: Kind) {
  h.it = relic;
  h.book = sellersAt(k.asks, k);
  Object.assign(mkt, { model: m, rules: settings({}), advice: adviceFor(k.squad), books: {} });
  const made: number[] = [];
  market.create = (async (o: { platinum: number }) => (made.push(o.platinum), { id: "new" })) as never;
  await mkt.startListing(m, relic.name, { subtype: k.subtype, quantity: 1 });
  const starts = mkt.draft?.platinum;
  mkt.draft!.quantity = 1;
  await mkt.submitDraft();
  return { starts, made, says: mkt.draftError };
}
for (const k of KINDS)
  test(`the listing form, ${named(k)}: starts at what sellers ask, and the last check keeps the relic, as before`, async () => {
    const { starts, made, says } = await formAt(world(), k);
    assert.deepEqual([starts, made], [k.asks, []]);
    assert.match(says ?? "", /5 kept: worth more cracked: about/);
  });
test("the listing form, for one that sells for more than a crack: never under its crack value, where the next pass would lift it", async () => {
  // Sold for 50p, a crack is worth 43.6p; one seller at 30p, the next two at 48p.
  const k = KINDS[1];
  const m = world({ sold: { intact: 5, radiant: 50 } });
  h.it = relic;
  h.book = [seller(30, "radiant"), seller(48, "radiant"), seller(48, "radiant")];
  const s = settings({});
  Object.assign(mkt, { model: m, rules: s, advice: adviceFor(1), books: {} });
  await mkt.startListing(m, relic.name, { subtype: "radiant", quantity: 1 });
  assert.equal(mkt.draft?.platinum, 44);
  assert.equal(mkt.planFor(m, s, at(44, k))?.change, false, "and the next pass leaves it there");
});
test("the listing form, for one the last check lets go (it sold for more lately): listed at what sellers ask, not at its crack value", async () => {
  const { starts, made, says } = await formAt(world({ sold: { intact: 5, radiant: 200 } }), KINDS[0]);
  assert.deepEqual([starts, made], [20, [20]], says ?? "");
});

test("Sell spares keeps it, also when what it sold for lately is high and a seller in game asks little", () => {
  // Dozens offline ask 160p and it sold for 200p; in game it goes for 20p. A crack is worth 150p.
  const k = KINDS[0];
  const m = world({ sold: { intact: 5, radiant: 200 } });
  const book = [...sellersAt(20, k), ...Array.from({ length: 9 }, () => seller(160, "radiant")).map((o) => ({ ...o, user: { ...o.user, status: "offline" } }))];
  const t = { name: relic.name, item: relic, kind: "relic", rank: null, subtype: "radiant", quantity: 2, why: "Beats a crack", crack: k.crack } as unknown as SellTarget;
  const c = { model: m, index: indexItems([relic]), orders: [], me: { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true }, books: { neo_z9_relic: book }, minPrice: 1, minShare: 0, floors: {}, paused: {}, sell: defaultSellChoices(), advice: adviceFor(4), platform: "pc" } as unknown as BulkContext;
  const out = bulkPlan(c, defaultSparesRules(), [t]);
  assert.deepEqual(out.map((a) => a.type), ["skip"], JSON.stringify(out.map((a) => [a.type, "platinum" in a ? a.platinum : null, a.why])));
});

test("the figures in words: solo or in a radshare, sold for or only asked, or not known", () => {
  const c = { worth: 150, sells: 20, asked: false };
  assert.equal(`${crackFigures(c, 4)}: ${crackAdvice(true)}`, "Worth about 150p opened in a radshare, sells for about 20p: open it, or take it down");
  assert.equal(`${crackFigures({ ...c, worth: 43.6 }, 1)}: ${crackAdvice(false)}`, "Worth about 43.6p opened, sells for about 20p: better opened than listed");
  assert.equal(crackFigures({ ...c, asked: true }, 1), "Worth about 150p opened, sellers ask about 20p");
  assert.equal(crackFigures({ ...c, sells: null }, 1), "Worth about 150p opened, what it sells for isn't known");
});

test("the plan says what it sells for: the market price, or less when it sold for less; only asked when no sold price is known", async () => {
  const k = KINDS[0];
  h.it = relic;
  Object.assign(mkt, { items: [relic], advice: adviceFor(4), books: { neo_z9_relic: { at: h.now, orders: sellersAt(30, k) } } });
  const crack = (m: Model) => mkt.planFor(m, settings({}), at(25, k))?.crack;
  assert.deepEqual(crack(world()), { worth: 150, sells: 20, asked: false });
  assert.deepEqual(crack(world({ sold: { intact: 5, radiant: 90 } })), { worth: 150, sells: 30, asked: false });
  assert.deepEqual(crack(world({ sold: null })), { worth: 150, sells: 30, asked: true });
  assert.equal(crack(world({ sold: { intact: 5, radiant: 90 }, part: 30 })), undefined, "sells for more than it is worth opened");
});

test("a crack value over the price only through a reward nobody bought that day names it; one that sold, or that isn't needed for it, doesn't", () => {
  const rests = { name: PART, price: 436.2 };
  assert.deepEqual(crackLeansOn(world({ asked: true }), relic.name, "radiant", 20, 0, 4), rests);
  assert.deepEqual(crackLeansOn(world({ asked: true }), relic.name, null, 5), rests, "an intact one, solo");
  assert.equal(crackLeansOn(world(), relic.name, "radiant", 20, 0, 4), null, "it sold");
  // Its 45 ducats, at 20p each, are worth more than the relic's price without the ask.
  assert.equal(crackLeansOn(world({ asked: true, part: 950 }), relic.name, "radiant", 20, 20, 4), null);
  assert.equal(leansWords(rests), `That counts ${PART} at 436.2p, which is only what sellers ask: none or too few sold that day`);
});

test("a check that leaves such a listing alone doesn't say that everything matches the market", async () => {
  const k = KINDS[0];
  h.mine = [at(151, k)];
  h.book = sellersAt(20, k);
  h.it = relic;
  mkt.advice = adviceFor(4);
  const s = settings({});
  const r = await mkt.reprice(world(), s, false);
  assert.deepEqual([r?.off, r?.opened], [0, 1]);
  assert.match(mkt.log[0].text, /^Prices checked: nothing to change; 1 relic listing is worth no less opened, and kept at its price/);
  await timedPass(s, world());
  assert.doesNotMatch(logText(), /matches/);
});
