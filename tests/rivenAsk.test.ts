// What to ask for a riven (core/rivenAsk.ts): the one line, the price Sell opens at, the figures
// under it, and saying so when the estimate and similar listings are far apart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FAR, FAR_PLAT, checkOthers, farOver, listedFigures, rivenAsk, sellHint, sellNote, tradedFigure } from "../src/lib/core/rivenAsk";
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
  assert.equal(a.apart, "Far apart: the estimate is 360p, but the cheapest with the same two best stats ask from 35p, around 85p. Compare before you set a price.");
  assert.equal(a.open, 360, "the price is not changed by it");
  assert.equal(sellNote(a.open, a, similar, 2), a.apart);
  assert.equal(sellNote(null, a, similar, 2), a.apart, "nor does emptying the box hide it");
});

test("similar rivens listed far over the estimate: said too", () => {
  const a = rivenAsk({ mid: 100, lo: 80, hi: 140 }, listed(300, 380, 400), 2);
  assert.equal(a.apart, "Far apart: the estimate is 100p, but even the cheapest with the same two best stats ask from 300p, around 380p. Compare before you set a price.");
});

test("the only similar one is spoken of as one", () => {
  assert.equal(rivenAsk(est, listed(85), 1).apart, "Far apart: the estimate is 360p, but the only one with the same best stat asks 85p. Compare before you set a price.");
  assert.equal(rivenAsk(null, listed(85), 2).basis, "The only one with the same two best stats asks 85p. There is no estimate for this riven yet");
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
  assert.equal(a.basis, "The cheapest with the same two best stats ask from 35p, around 85p. There is no estimate for this riven yet");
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
  assert.equal(sellNote(700, a, similar, 2), "The cheapest with the same two best stats ask from 240p, around 320p, far under this price. Compare before you set a price.");
  assert.equal(sellNote(700, rivenAsk(est, none, 2), none, 2), null, "nothing to compare with");
});

test("the figures from the check are named for what they are", () => {
  const plain = (...a: Parameters<typeof listedFigures>) => listedFigures(...a).map(({ how, ...f }) => f);
  assert.deepEqual(plain("Hek", listed(35, 60, 85, 120, 150), listed(20, 40), 2), [
    { label: "Listed with the same two best stats", value: 85, from: 35 },
    { label: "Any Hek riven, cheapest listed", value: 20 },
  ]);
  assert.deepEqual(plain("Hek", listed(85), null, 2), [{ label: "Listed with the same two best stats", value: 85, from: null }], "one price once; the weapon's own search failed: nothing said of it");
  assert.deepEqual(listedFigures("Hek", none, none, 2).map((f) => f.none), ["none", "none"]);
  assert.equal(listedFigures("Hek", listed(20), listed(20), 0).length, 1, "nothing shared: the weapon's alone");
});

test("each figure's tooltip is true of it, however many are listed", () => {
  const how = (...prices: number[]) => listedFigures("Hek", listed(...prices), listed(20, 40, 60, 80, 90), 2).map((f) => f.how!);
  assert.match(how(35, 60, 85, 120, 150, 200)[0], /the middle of the five cheapest$/);
  assert.match(how(35, 60, 85, 120)[0], /the third cheapest of the four listed$/);
  assert.match(how(35, 60, 85)[0], /the middle of the three listed$/);
  assert.match(how(35, 900)[0], /the dearer of the two listed$/);
  assert.match(how(85)[0], /what the only one asks$/);
  assert.match(how(85)[1], /the cheapest, whatever its stats$/);
  assert.doesNotMatch(how(85)[1], /five/, "the weapon's figure is simply the cheapest");
});

// The middle of the five cheapest can be dear while one is listed far under it.
test("a cheap one under a dear middle: both are named, and 'even the cheapest' isn't said", () => {
  const said = (mid: number, ...prices: number[]) => rivenAsk({ mid, lo: mid, hi: mid }, listed(...prices), 2).apart;
  assert.equal(said(360, 35, 900), "Far apart: the estimate is 360p, but the cheapest with the same two best stats ask from 35p, around 900p. Compare before you set a price.");
  assert.equal(said(360, 35, 40, 900, 950, 1000), said(360, 35, 900), "not decided by how many are listed");
  assert.equal(said(40, 35, 85), "Far apart: the estimate is 40p, but the cheapest with the same two best stats ask from 35p, around 85p. Compare before you set a price.");
  const d = rivenAsk(null, listed(35, 900), 2);
  assert.equal(d.basis, "The cheapest with the same two best stats ask from 35p, around 900p. There is no estimate for this riven yet");
  assert.equal(d.open, 900, "the price Sell opens at stays");
});

test("'even the cheapest' only when the lowest price is itself far over the estimate", () => {
  const said = (...prices: number[]) => rivenAsk({ mid: 100, lo: 80, hi: 140 }, listed(...prices), 2).apart!;
  assert.match(said(200, 380, 400), /but even the cheapest with/);
  assert.match(said(199, 380, 400), /but the cheapest with/);
  assert.match(said(380, 380, 400), /ask 380p\./, "one price is said once");
});

test("the player's own auction is not a similar riven, and the rest are said to be others'", () => {
  const search = [{ id: "mine", price: 480 }, { id: "theirs", price: 210 }, { id: "too", price: 90 }] as RivenAuction[];
  const e = { mid: 200, lo: 150, hi: 260 };
  const own = new Set(["mine"]);
  const alone = checkOthers(search.slice(0, 1), own);
  assert.equal(rivenAsk(e, alone, 2).apart, null);
  assert.equal(rivenAsk(null, alone, 2).line, null, "nor is it the price to ask with no estimate");
  assert.match(rivenAsk(null, alone, 2).basis, /nobody else lists one with/);
  assert.deepEqual(listedFigures("Hek", alone, alone, 2).map((f) => f.none), ["no others", "no others"]);
  const one = checkOthers(search.slice(0, 2), own);
  assert.deepEqual(one, { lowest: 210, typical: 210, count: 1, ownOut: true });
  assert.match(rivenAsk(null, one, 2).basis, /^The only other one with the same two best stats asks 210p\./);
  assert.match(listedFigures("Hek", one, null, 2)[0].how!, /what the only other one asks$/);
  assert.match(rivenAsk(null, checkOthers(search, own), 2).basis, /^The cheapest others with the same two best stats ask from 90p, around 210p\./);
});

test("below max rank: the card and the Sell form say it may sell for less than the estimate, at max rank they don't", () => {
  const similar = listed(240, 300, 320);
  for (const rank of [0, 3, 7]) {
    const less = `Yours is rank ${rank} of 8 and may sell for less`;
    const a = rivenAsk(est, similar, 2, rank);
    assert.equal(a.basis, `Estimate at max rank: the middle half of rivens like it. ${less}`);
    assert.equal(sellHint(est, similar, rank), `Estimate 360p at max rank (the middle half of listings like it ask 260–380p); similar ones are listed from 240p, around 300p. ${less} than the estimate. To sell sooner, ask toward the lower end.`);
    assert.deepEqual([a.line, a.open], ["Ask about 260–380p", 360], "words only: no price moves");
  }
  assert.doesNotMatch(rivenAsk(est, similar, 2, 8).basis, /may sell for less/);
  assert.equal(sellHint(est, similar, 8), "Estimate 360p at max rank (the middle half of listings like it ask 260–380p); similar ones are listed from 240p, around 300p. To sell sooner, ask toward the lower end.");
});

test("below max rank with no estimate: nothing is said of one", () => {
  assert.doesNotMatch(rivenAsk(null, listed(85), 2, 0).basis, /rank/);
  assert.equal(sellHint(null, listed(85), 0), "Similar ones are listed for 85p. To sell sooner, ask toward the lower end.");
  assert.equal(sellHint(null, none, 0), null);
  assert.match(sellHint(est, none, 0)!, /260–380p\)\. Yours is rank 0 of 8/);
  assert.match(sellHint(est, null, 8)!, /260–380p\)\. To sell sooner/);
});

test("the player's own auction left out: no figure calls the rest all that is listed", () => {
  const figures = (...prices: number[]) => {
    const c = checkOthers([{ id: "mine", price: 30 }, ...prices.map((price, i) => ({ id: `o${i}`, price }))] as RivenAuction[], new Set(["mine"]));
    return listedFigures("Hek", c, c, 2);
  };
  const how = (...prices: number[]) => figures(...prices)[0].how!;
  assert.match(how(90), /what the only other one asks$/);
  assert.match(how(90, 210), /the dearer of the two others$/);
  assert.match(how(90, 210, 300), /the middle of the three others$/);
  assert.match(how(90, 210, 300, 400), /the third cheapest of the four others$/);
  assert.match(how(90, 210, 300, 400, 500, 600), /the middle of the five cheapest others$/);
  for (const n of [[90], [90, 210], [90, 210, 300, 400, 500]]) {
    const any = figures(...n)[1];
    assert.deepEqual([any.label, any.value], ["Any other Hek riven, cheapest listed", 90]);
    assert.match(any.how!, /This is the cheapest other than yours, whatever its stats$/);
  }
  const c = checkOthers([{ id: "mine", price: 30 }, { id: "a", price: 90 }] as RivenAuction[], new Set(["mine"]));
  assert.match(sellHint(est, c, 8)!, /; other similar ones are listed for 90p\./);
  assert.match(sellHint(null, c, 8)!, /^Other similar ones are listed for 90p\./);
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
  assert.match(page, /rivenAsk\(estimates\[r\.id\] \?\? null, pc, shared, r\.rank\)/);
  assert.match(page, /sellHint\(estimates\[r\.id\] \?\? null, pc, r\.rank\)/);
  // Signed out, or with prices kept from before a restart, the player's own can't be told apart.
  for (const key of ["any", "similar"]) assert.match(page, new RegExp(`key: "${key}",.*Your own auctions are left out where MyOrbiter can tell them apart`), `the ${key} column`);
  assert.match(page, /const own = \$derived\(new Set\(rivens\.mine\.map\(\(a\) => a\.id\)\)\)/);
  assert.match(page, /const pricesOf = .*checkOthers\(listed, own\)/);
  assert.match(page, /pc = c\?\.auctions \? pricesOf\(c\.auctions\)/, "the card's similar prices leave the player's own auction out");
  assert.doesNotMatch(page, /most around|mostly listed/, "the middle of the five cheapest isn't what most ask");
  assert.doesNotMatch(page, /Your rivens' going rate/, "last week's figures are the weapons'");
});
