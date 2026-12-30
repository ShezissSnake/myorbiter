// The listing form's floor and its sentence about Reprice are for the price typed, not for the price
// the listing has now. A relic listed at 48p whose floor, 46p, rests on a reward's guessed price: at
// 30p typed, Reprice would hold it at 30p (a guess never lifts a price), so the form names the 46p as
// what a guess would set and promises no raise to it. With the reward sold that day the 46p is a floor,
// and the form says, as before, that Reprice raises it. The form is drawn as the page draws it
// (ListDialog.svelte mounted on the stand-in DOM). The same holds with a share of the market value as
// a floor: a price typed inside the dead band of it (core/drift.ts) is left where it is, so the form
// promises no raise there either, and names the guess where one would set a higher floor. Made-up
// items and prices; every warframe.market call is replaced.
import "./support/dom";
import { flush, settle } from "./support/runes";
import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { clientComponentHooks } from "./support/client-component-hooks";
import type { Element } from "./support/dom";
import type { MarketSettings } from "../src/lib/backend";
import type { MarketItem } from "../src/lib/core/market";
import type { Model } from "../src/lib/core/model";
import type { Bundle } from "../src/lib/core/types";

const FORM = new URL("../src/lib/ui/ListDialog.svelte", import.meta.url).href;
const HARNESS = new URL("./relicFormTyped.virtual.svelte", import.meta.url).href;
registerHooks(
  clientComponentHooks({
    [HARNESS]: `<script module lang="ts">
  export { mount, unmount } from "svelte";
</script>
<script lang="ts">
  import ListDialog from "${FORM}";
  let { model, market, advice }: { model: any; market: any; advice: any } = $props();
</script>
<ListDialog {model} {market} {advice} go={() => {}} />
`,
  }),
);
const { document, HTMLElement } = await import("./support/dom");
// What the dialog's shade, hover card and opening motion use, which the stand-in DOM leaves out; and what
// Svelte asks a browser for here: it watches the variant <select>'s options with an observer (nothing
// here changes them) and reads those options, and asks whether the relic's picture is a media element.
const data = new WeakMap<object, Record<string, string>>();
Object.defineProperty(HTMLElement.prototype, "dataset", {
  get(this: object) {
    if (!data.has(this)) data.set(this, {});
    return data.get(this);
  },
});
Object.assign(HTMLElement.prototype, { animate: () => ({ cancel() {}, currentTime: 0, onfinish: null }) });
Object.defineProperty(HTMLElement.prototype, "options", { get(this: Element) { return this.findAll((e) => e.localName === "option"); } });
Object.assign(document, { documentElement: new HTMLElement("html") });
Object.assign(globalThis, { HTMLMediaElement: class {}, MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } } });
const { default: Wrapper, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };
const { h, logText, mkt, order, seller, settings } = await import("./support/pass");
const { buildModel } = await import("../src/lib/core/model");

const relic: MarketItem = { id: "z9", slug: "neo_z9_relic", gameRef: null, name: "Neo Z9 Relic", maxRank: null, subtypes: ["intact", "exceptional", "flawless", "radiant"], tags: ["relic"] };
const RARE = "Example Prime Systems Blueprint";
const COMMON = "Example Prime Chassis Blueprint";
/** Something that is no relic, sold for 60p lately: the share of the market value is its only floor here. */
const MOD = "Example Mod";
const mod: MarketItem = { id: "m1", slug: "example_mod", gameRef: null, name: MOD, maxRank: 5, subtypes: null, tags: ["mod"] };
const RATE = 0.1;
const DAY = "2026-11-08";
/**
 * Neo Z9 Radiant sold for 60p lately. A crack of it is worth 45p with its rare part (100 ducats, 10%)
 * at the 380p sellers ask, and 8p with that part at its ducats. `sold`: the part sold that day, so
 * its price is no guess; otherwise its last sale was days before. `asked`: what sellers ask for the
 * rare part (at 210p a crack is worth 28p).
 */
function world(sold: boolean, asked = 380): Model {
  const rewards = (rare: number) => [{ name: RARE, rarity: "Rare", chance: rare }, { name: COMMON, rarity: "Common", chance: 100 - rare }];
  return buildModel({
    observed_at: h.now / 1000 - 60,
    inventory: [
      { item_id: "/Example/ExamplePrime", name: "Example Prime", category: "warframe", quantity: 1, mastered: true, image_name: null, rank: null, max_rank: null },
      { item_id: "/Example/Mod", name: MOD, category: "mod", quantity: 5, mastered: false, image_name: null, rank: 0, max_rank: 5 },
      ...["Intact", "Radiant"].map((r) => ({ item_id: `/Relic/Z9${r}`, name: `Neo Z9 ${r}`, category: "relic", quantity: 5, mastered: false, image_name: null, rank: null, max_rank: null })),
    ],
    catalog: [{ uniqueName: "/Example/ExamplePrime", name: "Example Prime", category: "Warframes", masterable: true, isPrime: true, components: [{ uniqueName: "/Example/Systems", name: "Systems", ducats: 100, itemCount: 1 }, { uniqueName: "/Example/Chassis", name: "Chassis", ducats: 15, itemCount: 1 }] }],
    relics: [
      { uniqueName: "/Relic/Z9Intact", name: "Neo Z9 Intact", vaulted: false, rewards: rewards(2) },
      { uniqueName: "/Relic/Z9Radiant", name: "Neo Z9 Radiant", vaulted: false, rewards: rewards(10) },
    ],
    prices: {
      prices: { [RARE]: asked, [COMMON]: 7.8, "Neo Z9 Relic": 60, "Neo Z9 Relic (Radiant)": 60, [MOD]: 60 },
      max_rank_prices: {},
      dump_date: DAY,
      trade_rate: { "Example Other Part": [4, 9, DAY], [RARE]: sold ? [4, 9, DAY] : [0.1, 9, "2026-11-02"], [COMMON]: [6, 9, DAY] },
    },
  } as unknown as Bundle);
}
const advice = { platPerDucat: RATE, minPlat: 0, slowBelow: 1, squad: 1 };
/** The form opened on the Radiant listing, up at 48p (`listed`), with sellers in game at 30p, 48p and 48p (`asks`); then `price` typed. */
async function typed(m: Model, s: MarketSettings, price: number, asks = [30, 48, 48], listed = 48) {
  h.it = relic;
  h.mine = [order(listed, "a", { itemId: "z9", subtype: "radiant" })];
  h.book = asks.map((p) => seller(p, "radiant"));
  Object.assign(mkt, { model: m, rules: s, advice, books: {}, items: [relic] });
  await mkt.refresh(s);
  await mkt.startListing(m, relic.name, { subtype: "radiant", quantity: 1 });
  assert.equal(mkt.draft?.platinum, listed, "the box starts at the listing's own price");
  mkt.draft!.platinum = price;
  return mkt.draft!;
}
/** The form as the page draws it, in one line. */
async function drawn(m: Model, s: MarketSettings): Promise<string> {
  const target = document.body.appendChild(document.createElement("div")) as unknown as Element;
  const handle = mount(Wrapper, { target, props: { model: m, market: s, advice } });
  try {
    await settle();
    flush();
    return target.textContent.replace(/\s+/g, " ");
  } finally {
    unmount(handle);
    target.remove();
  }
}
/** The form sent as it stands (only the price changes), then Check prices and Reprice: every price sent. */
async function sentThenRepriced(m: Model, s: MarketSettings): Promise<[string, number][]> {
  mkt.draft!.quantity = 0;
  await mkt.submitDraft();
  assert.equal(mkt.draftError, null);
  mkt.books = {};
  await mkt.reprice(m, s, false);
  await mkt.reprice(m, s, true);
  return h.sent;
}

test("listed at 48p, 30p typed, the 46p resting on a guessed reward price: the form promises no raise, and none comes", async () => {
  const m = world(false);
  const s = settings({});
  const d = await typed(m, s, 30);
  const text = await drawn(m, s);
  assert.doesNotMatch(text, /raises it toward/, "no raise promised");
  assert.doesNotMatch(text, /Under the 46p floor Orders keeps it at/, "46p is no floor Orders keeps it at");
  assert.match(text, new RegExp(`Under 46p, the floor Orders would keep it at if ${RARE} sold for what sellers ask, which is a guess: it goes up at 30p, and Apply automatically doesn't raise it to 46p on a guess\\.`));
  // The line under it still says what the choice depends on.
  assert.match(text, new RegExp(`whether cracking beats selling at 30p depends on what ${RARE} really sells for`));
  // The store's plan is for the 30p typed: held there, with the floor the guess would set named apart.
  const p = mkt.formPlan(m, s, d)!;
  assert.deepEqual([p.target, p.change, p.heldByGuess, p.guessFloor], [30, false, true, 46]);
  assert.ok(mkt.formFloor(m, s, d)! <= 30, `no floor over the price typed: ${mkt.formFloor(m, s, d)}`);
  // Sent as typed: Reprice leaves it at 30p, as the form said.
  assert.deepEqual(await sentThenRepriced(m, s), [["a", 30]], logText());
});

test("the same with Apply automatically off: Reprice on Orders is named", async () => {
  const m = world(false);
  const s = settings({}, { auto: false });
  await typed(m, s, 30);
  assert.match(await drawn(m, s), /it goes up at 30p, and Reprice on Orders doesn't raise it to 46p on a guess\./);
});

test("20p typed, under the cheapest seller: Reprice raises it to that seller's 30p and no further, and the form promises no more", async () => {
  const m = world(false);
  const s = settings({});
  const d = await typed(m, s, 20);
  const text = await drawn(m, s);
  assert.doesNotMatch(text, /raises it toward/);
  assert.match(text, new RegExp(`Under 46p, the floor Orders would keep it at if ${RARE} sold for what sellers ask, which is a guess: it goes up at 20p, and Apply automatically doesn't raise it to 46p on a guess\\.`));
  const p = mkt.formPlan(m, s, d)!;
  assert.deepEqual([p.target, p.change, p.heldByGuess, p.guessFloor], [30, true, undefined, 46]);
  assert.deepEqual(await sentThenRepriced(m, s), [["a", 20], ["a", 30]], logText());
});

test("at the listing's own 48p, and at 46p typed: nothing is said of a floor", async () => {
  const m = world(false);
  const s = settings({});
  for (const price of [48, 46]) {
    const d = await typed(m, s, price);
    const text = await drawn(m, s);
    assert.doesNotMatch(text, /Under (the )?\d+p/, `${price}p typed`);
    const p = mkt.formPlan(m, s, d)!;
    assert.deepEqual([p.floor, mkt.formFloor(m, s, d), p.heldByGuess, p.guessFloor], [46, 46, undefined, undefined], `${price}p typed`);
  }
});

test("the reward sold that day, so 46p is a floor: 30p typed is under it, and Reprice raises it, as the form says", async () => {
  const m = world(true);
  const s = settings({});
  const d = await typed(m, s, 30);
  const text = await drawn(m, s);
  assert.match(text, /Under the 46p floor Orders keeps it at .*: it goes up at 30p, and Apply automatically raises it toward 46p when it next reprices, not now\./);
  assert.doesNotMatch(text, /guess/);
  assert.deepEqual([mkt.formFloor(m, s, d), mkt.formPlan(m, s, d)?.heldByGuess, mkt.formPlan(m, s, d)?.guessFloor], [46, undefined, undefined]);
  assert.deepEqual(await sentThenRepriced(m, s), [["a", 30], ["a", 46]], logText());
});

test("the listing's own floor still counts at the price typed: under it, the form says Reprice raises it, and it does", async () => {
  const m = world(false);
  const s = settings({}, { floors: { "z9||radiant": 35 } });
  const d = await typed(m, s, 30);
  const text = await drawn(m, s);
  assert.match(text, /Under the 35p floor Orders keeps it at .*: it goes up at 30p, and Apply automatically raises it toward 35p when it next reprices, not now\./);
  assert.doesNotMatch(text, /Under 46p/, "one floor is named, the one that holds");
  assert.equal(mkt.formFloor(m, s, d), 35);
  assert.deepEqual(await sentThenRepriced(m, s), [["a", 30], ["a", 35]], logText());
});

test("the price the form proposes for a relic listing of its own doesn't go by a price typed since", async () => {
  const m = world(false);
  const s = settings({});
  // Nothing listed yet, and then with the listing at 48p (the proposal is for a second listing): the
  // form proposes a price, another is typed, and the proposal worked out again is the same.
  for (const mine of [[], [order(48, "a", { itemId: "z9", subtype: "radiant" })]]) {
    h.it = relic;
    h.mine = mine;
    h.book = [seller(30, "radiant"), seller(48, "radiant"), seller(48, "radiant")];
    Object.assign(mkt, { model: m, rules: s, advice, books: {}, items: [relic] });
    await mkt.refresh(s);
    await mkt.startListing(m, relic.name, { subtype: "radiant", quantity: 1 });
    assert.equal(mkt.draft!.market, 46, `${mine.length} listed`);
    for (const price of [1, 30, 500]) {
      mkt.draft!.platinum = price;
      await mkt.priceDraft();
      assert.equal(mkt.draft!.market, 46, `${mine.length} listed, ${price}p typed`);
    }
    mkt.closeDraft();
  }
});

test("a listing of its own, 30p typed under the 46p the form proposed: the same words, and no raise promised", async () => {
  const m = world(false);
  const s = settings({});
  h.it = relic;
  h.mine = [];
  h.book = [seller(30, "radiant"), seller(48, "radiant"), seller(48, "radiant")];
  Object.assign(mkt, { model: m, rules: s, advice, books: {}, items: [relic] });
  await mkt.refresh(s);
  await mkt.startListing(m, relic.name, { subtype: "radiant", quantity: 1 });
  assert.equal(mkt.draft!.platinum, 46);
  assert.doesNotMatch(await drawn(m, s), /Under (the )?\d+p/, "at the price proposed");
  mkt.draft!.platinum = 30;
  const text = await drawn(m, s);
  assert.doesNotMatch(text, /raises it toward/);
  assert.match(text, /Under 46p, the floor Orders would keep it at if .* sold for what sellers ask, which is a guess: it goes up at 30p, and Apply automatically doesn't raise it to 46p on a guess\./);
  mkt.closeDraft();
});

// With a share of the market value as a floor (Orders' Floor, 50% as new settings have it). Under it
// and inside the dead band, Reprice sends nothing: the change is too small (core/drift.ts).
const FLOORS = "Floor on Orders, minimums on Sell spares, its ducats or crack value, or a share of the market value";
const paren = (t: string) => t.replace(/[()]/g, "\\$&");
const stays = (floor: number, price: number, reprice = "Apply automatically") =>
  new RegExp(paren(`Under the ${floor}p floor Orders keeps it at (${FLOORS}): it goes up at ${price}p, and ${reprice} leaves it there: ${floor}p is within 2p or 5% (whichever is more) of ${price}p, too small a change to send.`));

test("half the market value as a floor, 22p typed just under its 24p and under the 46p resting on a guess: no raise promised, the guess named, and none comes", async () => {
  const m = world(false);
  const s = settings({}, { minShare: 0.5 });
  const d = await typed(m, s, 22, [20, 48, 48]);
  const p = mkt.formPlan(m, s, d)!;
  assert.deepEqual([p.floor, p.target, p.change, p.heldByGuess, p.guessFloor], [24, 22, false, true, 46]);
  const text = await drawn(m, s);
  assert.doesNotMatch(text, /raises it toward/, "no raise promised");
  assert.match(text, new RegExp(`Under 46p, the floor Orders would keep it at if ${RARE} sold for what sellers ask, which is a guess: it goes up at 22p, and Apply automatically doesn't raise it to 46p on a guess\\.`));
  assert.doesNotMatch(text, /Under the \d+p floor/, "one line: the guess is why nothing raises it");
  assert.deepEqual(await sentThenRepriced(m, s), [["a", 22]], logText());
});

test("the same with the sellers at 30p, 48p and 48p and 70% as the share: 33p typed, just under its 34p", async () => {
  const m = world(false);
  const s = settings({}, { minShare: 0.7 });
  const d = await typed(m, s, 33);
  const p = mkt.formPlan(m, s, d)!;
  assert.deepEqual([p.floor, p.target, p.change, p.heldByGuess, p.guessFloor], [34, 33, false, true, 46]);
  const text = await drawn(m, s);
  assert.doesNotMatch(text, /raises it toward/, "no raise promised");
  assert.match(text, /it goes up at 33p, and Apply automatically doesn't raise it to 46p on a guess\./);
  assert.deepEqual(await sentThenRepriced(m, s), [["a", 33]], logText());
});

test("a crack worth 28p on a guess, half the market value (30p) the floor over it: 28p typed stays at 28p, and the form says so", async () => {
  const m = world(false, 210);
  const s = settings({}, { minShare: 0.5 });
  const d = await typed(m, s, 28, [28, 60, 60], 60);
  // Only the guess would lift it (28p is under what beats a 28p crack, 29p); without it, 30p is too near.
  const p = mkt.formPlan(m, s, d)!;
  assert.deepEqual([p.floor, p.target, p.change, p.heldByGuess, p.guessFloor], [30, 28, false, true, undefined]);
  const text = await drawn(m, s);
  assert.doesNotMatch(text, /raises it toward/, "no raise promised");
  assert.match(text, stays(30, 28));
  assert.deepEqual(await sentThenRepriced(m, s), [["a", 28]], logText());
});

test("29p typed there, and with Apply automatically off: left at 29p, and the form says so", async () => {
  const m = world(false, 210);
  for (const [auto, reprice] of [[true, "Apply automatically"], [false, "Reprice on Orders"]] as const) {
    const s = settings({}, { minShare: 0.5, auto });
    const d = await typed(m, s, 29, [28, 60, 60], 60);
    const p = mkt.formPlan(m, s, d)!;
    assert.deepEqual([p.floor, p.target, p.change, p.reason, p.heldByGuess], [30, 29, false, "steady", undefined], reprice);
    const text = await drawn(m, s);
    assert.doesNotMatch(text, /raises it toward/, reprice);
    assert.match(text, stays(30, 29, reprice));
    assert.deepEqual(await sentThenRepriced(m, s), [["a", 29]], logText());
    h.sent = [];
  }
});

test("the reward sold that day, so the 28p crack is no guess: 28p typed, under what beats it, is raised to the 30p floor whatever the gap, as the form says; 29p typed stays", async () => {
  const m = world(true, 210);
  const s = settings({}, { minShare: 0.5 });
  await typed(m, s, 28, [28, 60, 60], 60);
  let text = await drawn(m, s);
  assert.match(text, /Under the 30p floor Orders keeps it at .*: it goes up at 28p, and Apply automatically raises it toward 30p when it next reprices, not now\./);
  assert.doesNotMatch(text, /leaves it there/);
  assert.deepEqual(await sentThenRepriced(m, s), [["a", 28], ["a", 30]], logText());
  h.sent = [];
  await typed(m, s, 29, [28, 60, 60], 60);
  text = await drawn(m, s);
  assert.doesNotMatch(text, /raises it toward/);
  assert.match(text, stays(30, 29));
  assert.deepEqual(await sentThenRepriced(m, s), [["a", 29]], logText());
});

test("a listing of its own with half the market value as a floor, 22p typed: the same words, and no raise promised", async () => {
  const m = world(false);
  const s = settings({}, { minShare: 0.5 });
  h.it = relic;
  h.mine = [];
  h.book = [20, 48, 48].map((p) => seller(p, "radiant"));
  Object.assign(mkt, { model: m, rules: s, advice, books: {}, items: [relic] });
  await mkt.refresh(s);
  await mkt.startListing(m, relic.name, { subtype: "radiant", quantity: 1 });
  mkt.draft!.platinum = 22;
  const p = mkt.formPlan(m, s, mkt.draft!)!;
  assert.deepEqual([p.floor, p.target, p.change, p.heldByGuess, p.guessFloor], [24, 22, false, true, 46]);
  const text = await drawn(m, s);
  assert.doesNotMatch(text, /raises it toward/, "no raise promised");
  assert.match(text, /Under 46p, the floor Orders would keep it at if .* sold for what sellers ask, which is a guess: it goes up at 22p, and Apply automatically doesn't raise it to 46p on a guess\./);
  assert.doesNotMatch(text, /Under the \d+p floor/);
  mkt.closeDraft();
});

test("not only relics: a mod listed at 60p, half its 60p market value the floor, 29p typed stays at 29p and the form says so; 27p typed is raised to 30p, as the form says", async () => {
  const m = world(true);
  const s = settings({}, { minShare: 0.5 });
  for (const [price, sent] of [[29, [["a", 29]]], [27, [["a", 27], ["a", 30]]]] as const) {
    h.it = mod;
    h.mine = [order(60, "a", { itemId: "m1", rank: 0 })];
    h.book = [28, 60, 60].map((p) => ({ ...seller(p), rank: 0 }));
    h.sent = [];
    Object.assign(mkt, { model: m, rules: s, advice, books: {}, items: [mod] });
    await mkt.refresh(s);
    await mkt.startListing(m, MOD, { rank: 0, quantity: 1 });
    assert.equal(mkt.draft?.platinum, 60, "the box starts at the listing's own price");
    mkt.draft!.platinum = price;
    assert.equal(mkt.formFloor(m, s, mkt.draft!), 30);
    const text = await drawn(m, s);
    if (price === 29) {
      assert.doesNotMatch(text, /raises it toward/);
      assert.match(text, stays(30, 29));
    } else {
      assert.match(text, /Under the 30p floor Orders keeps it at .*: it goes up at 27p, and Apply automatically raises it toward 30p when it next reprices, not now\./);
      assert.doesNotMatch(text, /leaves it there/);
    }
    assert.deepEqual(await sentThenRepriced(m, s), sent, logText());
  }
});
