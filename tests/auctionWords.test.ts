// What Orders says about your riven auctions' prices, and Find a riven about others': the estimate is for the riven at max rank, so
// the figure, both tags and the advice in them say so, and an auction listed below max rank is never
// told that its low price loses platinum.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { dealTitle, estimateWords, foundTitle, priceTag, rankShown } from "../src/lib/core/auctionWords";

const e = { mid: 540, lo: 304, hi: 1560 };

test("the estimate says at max rank, in the figure and on hover", () => {
  for (const rank of [0, 3, 8]) {
    const w = estimateWords(e, rank);
    assert.equal(w.label, "estimate ~540p at max rank");
    assert.match(w.title, /listed for at max rank: the middle half of such listings ask 304–1560p/);
  }
});

test("an auction listed below max rank is told it may sell for less, one at max rank isn't", () => {
  for (const rank of [0, 3, 7]) assert.match(estimateWords(e, rank).title, new RegExp(`This one is listed at rank ${rank} of 8 and may sell for less`));
  assert.doesNotMatch(estimateWords(e, 8).title, /may sell for less|listed at rank/);
});

test("both tags say at max rank, in the tag and on hover, at every rank", () => {
  for (const rank of [0, 3, 8]) {
    const over = priceTag(e, 1600, rank)!;
    assert.deepEqual([over.kind, over.label], ["over", "over at max rank"]);
    assert.match(over.title, /over what three in four rivens like it ask at max rank \(1560p\)/);
    assert.match(over.title, /may sit unsold/);
    const under = priceTag(e, 290, rank)!;
    assert.deepEqual([under.kind, under.label], ["under", "under at max rank"]);
    assert.match(under.title, /under what three in four rivens like it ask at max rank \(304p\)/);
  }
});

test("under: only a riven listed at max rank may be leaving platinum behind", () => {
  assert.match(priceTag(e, 290, 8)!.title, /you may be leaving platinum behind/);
  assert.doesNotMatch(priceTag(e, 290, 8)!.title, /may sell for less/);
  for (const rank of [0, 3, 7]) {
    const t = priceTag(e, 290, rank)!.title;
    assert.doesNotMatch(t, /leaving platinum/);
    assert.match(t, new RegExp(`listed at rank ${rank} of 8 and may sell for less, so its price may be right`));
  }
  assert.match(priceTag(e, 1600, 0)!.title, /listed at rank 0 of 8 and may sell for less/);
});

test("a price inside the range, at either end of it, or no buyout has no tag", () => {
  for (const buyout of [304, 540, 1560, null]) assert.equal(priceTag(e, buyout, 0), null);
  assert.equal(priceTag(e, 303, 8)?.kind, "under");
  assert.equal(priceTag(e, 1561, 8)?.kind, "over");
});

test("Find a riven: a listing below max rank may sell for less", () => {
  for (const rank of [0, 3, 7]) {
    assert.equal(foundTitle(e, rank), `At max rank: the middle half of listings like it ask 304–1560p. This one is listed at rank ${rank} of 8 and may sell for less`);
  }
  assert.equal(foundTitle(e, 8), "At max rank: the middle half of listings like it ask 304–1560p");
  assert.match(dealTitle(e), /under the lower end of the estimate's range at max rank \(304p\): cheap for a riven like it, unless/);
});

test("an auction sent without its rank isn't said to be at rank 0, nor at max rank: its estimate says how its stats were read", () => {
  const words = [estimateWords(e, null).title, priceTag(e, 290, null)!.title, priceTag(e, 1600, null)!.title, foundTitle(e, null)];
  for (const t of words) {
    assert.match(t, /listed without its rank, so its stats were read as an unranked riven's and the estimate may be off: below max rank it may sell for less/);
    assert.doesNotMatch(t, /rank 0|null|leaving platinum/);
  }
  assert.deepEqual([null, 0, 8].map(rankShown), ["R?", "R0", "R8"]);
});

test("Rivens takes the finder's words from here, and says it under the results and on the Estimate column", () => {
  const page = readFileSync(new URL("../src/lib/tabs/Rivens.svelte", import.meta.url), "utf8");
  assert.match(page, /foundTitle\(fe\.e, a\.rank\)/);
  assert.match(page, /dealTitle\(fe\.e\)/);
  assert.match(page, /rankShown\(a\.rank\)/);
  assert.match(page, /dealOf\(a\.price, e, a\.rank\)/);
  assert.match(page, /byDeal\(list, /);
  assert.match(page, /only listings at max rank are marked under, and Best deal puts them first/);
  assert.match(page, /Estimates are for the riven at max rank \(one below it may sell for less\)/);
  assert.match(page, /key: "estimate",.*one below max rank may sell for less/);
});

test("the showcase's estimate and the Rivens help on Sell say at max rank", () => {
  const page = readFileSync(new URL("../src/lib/tabs/Rivens.svelte", import.meta.url), "utf8");
  assert.match(page, /of: "estimate at max rank"/);
  const help = readFileSync(new URL("../src/lib/help/collection-b.ts", import.meta.url), "utf8");
  assert.match(help, /Sell starts at the Estimate at max rank\./);
});

test("Orders takes its words from here, and the Guide says the Estimate and Sell's price are for max rank", () => {
  const orders = readFileSync(new URL("../src/lib/tabs/Orders.svelte", import.meta.url), "utf8");
  assert.match(orders, /estimateWords\(e, a\.rank\)/);
  assert.match(orders, /priceTag\(e, a\.buyout, a\.rank\)/);
  assert.doesNotMatch(orders, /leaving platinum behind|estimate ~/);
  const guide = readFileSync(new URL("../src/lib/tabs/Guide.svelte", import.meta.url), "utf8");
  assert.match(guide, /an Estimate of what a riven like it is listed for at max rank \(one below max rank may sell for less\)/);
  assert.match(guide, /buyout filled in at the Estimate, which is for max rank whatever rank yours is/);
  assert.match(guide, /Find a riven: listings with their Estimate at max rank \(one below it may sell for less\)/);
});
