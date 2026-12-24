// What to ask for a riven (core/rivenAsk.ts): the one line, the price Sell opens at, the figures
// under it, and saying so when the estimate and similar listings are far apart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FAR, FAR_PLAT, farOver, listedFigures, rivenAsk, sellNote, tradedFigure } from "../src/lib/core/rivenAsk";
import { priceCheck, type RivenAuction, type RivenTrade } from "../src/lib/core/rivens";

const listed = (...prices: number[]) => priceCheck(prices.map((price) => ({ price }) as RivenAuction));
const none = listed();
const est = { mid: 360, lo: 260, hi: 380 };
const trade = (rerolled: boolean, median: number | null): RivenTrade => ({ kind: "Shotgun", weapon: "Hek", rerolled, median, avg: 80, min: 2, max: 1600, pop: 10 });

test("with an estimate: its range is the line, at max rank, and Sell opens at its middle", () => {
  const a = rivenAsk(est, listed(240, 300, 320, 330, 400), 2);
  assert.equal(a.line, "Ask about 260–380p");
  assert.match(a.basis, /at max rank/);
  assert.equal(a.open, 360);
  assert.equal(a.apart, null, "320p against 360p is close");
});

test("a range that rounds to one figure is said once, and thousands are grouped", () => {
  assert.equal(rivenAsk({ mid: 15, lo: 15, hi: 15 }, none, 2).line, "Ask about 15p");
  assert.equal(rivenAsk({ mid: 4400, lo: 1860, hi: 5800 }, none, 2).line, "Ask about 1,860–5,800p");
});

test("similar rivens listed far below the estimate: the card and the Sell form say so, with both figures", () => {
  const similar = listed(35, 60, 85, 120, 150, 220);
  const a = rivenAsk(est, similar, 2);
  assert.equal(a.apart, "Far apart: the estimate is 360p, but the cheapest with the same two best stats ask around 85p. Compare before you set a price.");
  assert.equal(a.open, 360, "the price is not changed by it");
  assert.equal(sellNote(a.open, a, similar, 2), a.apart);
  assert.equal(sellNote(null, a, similar, 2), a.apart, "nor does emptying the box hide it");
});

test("similar rivens listed far over the estimate: said too", () => {
  const a = rivenAsk({ mid: 100, lo: 80, hi: 140 }, listed(300, 380, 400), 2);
  assert.equal(a.apart, "Far apart: the estimate is 100p, but even the cheapest with the same two best stats ask around 380p. Compare before you set a price.");
});

test("the only similar one is spoken of as one", () => {
  assert.equal(rivenAsk(est, listed(85), 1).apart, "Far apart: the estimate is 360p, but the only one with the same best stat asks 85p. Compare before you set a price.");
  assert.equal(rivenAsk(null, listed(85), 2).basis, "What the only one with the same two best stats asks. There is no estimate for this riven yet");
});

test("far apart is twice as much and 20p or more", () => {
  assert.equal(FAR, 2);
  assert.equal(FAR_PLAT, 20);
  assert.ok(farOver(40, 20) && !farOver(39, 20), "20p apart, twice");
  assert.ok(!farOver(14, 6), "6p and 14p are both cheap");
  assert.ok(!farOver(300, 200), "100p apart, but not twice");
});

test("no estimate: what similar ones ask, named as that, and Sell opens there", () => {
  const a = rivenAsk(null, listed(35, 60, 85, 120, 150), 2);
  assert.equal(a.line, "Ask about 85p");
  assert.equal(a.basis, "What the cheapest with the same two best stats ask. There is no estimate for this riven yet");
  assert.equal(a.open, 85);
  assert.equal(a.apart, null);
});

test("no estimate and none similar listed: no price is made up", () => {
  const a = rivenAsk(null, none, 2);
  assert.deepEqual([a.line, a.open, a.apart], [null, null, null]);
  assert.match(a.basis, /^No price to go by/);
});

test("the price Sell opens at is what it was: the estimate, else what similar ones ask, else none", () => {
  for (const e of [est, null]) for (const s of [none, listed(85), listed(35, 60, 85, 120), listed(900, 950)]) {
    const a = rivenAsk(e, s, 2);
    assert.equal(a.open, e?.mid ?? s.typical ?? s.lowest ?? null);
    assert.equal(a.line == null, a.open == null, "a line and a price, or neither");
    // Never opens far over what similar ones ask without saying it.
    if (a.open != null && s.typical != null && farOver(a.open, s.typical)) assert.ok(sellNote(a.open, a, s, 2));
  }
});

test("a price typed far over similar ones is told, one near them isn't", () => {
  const similar = listed(240, 300, 320, 330, 400);
  const a = rivenAsk(est, similar, 2);
  assert.equal(sellNote(360, a, similar, 2), null);
  assert.equal(sellNote(700, a, similar, 2), "The cheapest with the same two best stats ask around 320p, far under this price. Compare before you set a price.");
  assert.equal(sellNote(700, rivenAsk(est, none, 2), none, 2), null, "nothing to compare with");
});

test("the figures from the check are named for what they are", () => {
  assert.deepEqual(listedFigures("Hek", listed(35, 60, 85, 120, 150), listed(20, 40), 2), [
    { label: "Listed with the same two best stats", value: 85, from: 35 },
    { label: "Any Hek riven, cheapest listed", value: 20 },
  ]);
  assert.deepEqual(listedFigures("Hek", listed(85), null, 2), [{ label: "Listed with the same two best stats", value: 85, from: null }], "one price once; the weapon's own search failed: nothing said of it");
  assert.deepEqual(listedFigures("Hek", none, none, 2).map((f) => f.none), ["none", "none"]);
  assert.equal(listedFigures("Hek", listed(20), listed(20), 0).length, 1, "nothing shared: the weapon's alone");
});

test("last week's price is the weapon's, not this roll's, cycled or not said apart", () => {
  assert.deepEqual(tradedFigure("Hek", { same: trade(true, 65), other: trade(false, 16) }, "2–8 Nov"), { label: "Cycled Hek rivens traded 2–8 Nov, any stats", value: 65 });
  assert.equal(tradedFigure("Hek", { same: null, other: trade(false, 16) }, null)!.label, "Unrolled Hek rivens traded last week, any stats", "only the other kind traded: named as that kind");
  assert.equal(tradedFigure("Hek", { same: trade(true, null), other: null }, null)!.none, "?");
  assert.equal(tradedFigure("Hek", { same: null, other: null }, null), null);
});

test("Rivens' card and Sell form use them", () => {
  const page = readFileSync(new URL("../src/lib/tabs/Rivens.svelte", import.meta.url), "utf8");
  assert.match(page, /openSell\(r, ask\?\.open \?\? null\)/);
  assert.match(page, /sellNote\(f\.buyout, ask, pc, shared\)/);
  assert.match(page, /\{ask\.apart\}/);
  assert.doesNotMatch(page, /Your rivens' going rate/, "last week's figures are the weapons'");
});
