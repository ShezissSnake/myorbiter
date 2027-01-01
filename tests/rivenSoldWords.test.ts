// A riven sold in a trade in game whose one fitting auction has no rank, or another rank than the
// riven sold: the auction may be another riven's, and the one-click close leaves the rank aside, so
// the notice (core/rivenSold.ts, App.svelte) and the band (ui/RivenSoldBand.svelte) say to check
// first which riven it is for. Made-up trades and auctions; nothing here reaches warframe.market.
import "./support/runes";
import { registerHooks } from "node:module";
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { componentHooks } from "./support/component-hooks";
import * as R from "../src/lib/core/rivenSold";
import type { MyAuction, RivenMeta } from "../src/lib/core/rivens";

registerHooks(componentHooks);
globalThis.fetch = (() => {
  throw new Error("no network in tests");
}) as never;

const { render } = await import("svelte/server");
const { rivens } = await import("../src/lib/rivenStore.svelte");
const { AUTO_TRADES_LINE } = await import("../src/lib/core/automation");
const { default: RivenSoldBand } = await import("../src/lib/ui/RivenSoldBand.svelte");

const meta: RivenMeta = { weapons: [{ slug: "braton", gameRef: "/W/Braton", name: "Braton", group: "primary", rivenType: "rifle" }], attributes: [] };
const NAME = "Braton Crita-hexacan";
const auction = (over: Partial<MyAuction> = {}): MyAuction => ({
  id: "a1", weapon: "braton", name: "crita-hexacan", starting: 100, buyout: 100, topBid: null, closed: false, visible: true, private: false, note: "", minRep: 0, updated: "",
  attributes: [], rerolls: 0, mr: 8, rank: 0, polarity: "madurai", ...over,
});
const NO_RANK = "warframe.market gave the auction without its rank, so it may be for another riven of that name";
const sold = (over: Partial<R.RivenSold> = {}): R.RivenSold => ({ trade: "1|10", riven: NAME, rank: 0, at: 1_791_918_527_000, partner: "Buyer1", auctions: ["a1"], state: "told", why: NO_RANK, ...over });

beforeEach(() => {
  rivens.meta = meta;
  rivens.mine = [];
  rivens.mineAt = 1;
});

/** The band's words as drawn, tags and extra spaces out, and its Close auction button's tooltip. */
function band(r: R.RivenSold, mine: MyAuction[], where?: string) {
  rivens.mine = mine;
  const { body } = render(RivenSoldBand, { props: { list: [r], ...(where ? { where } : {}) } });
  const text = body.replace(/<!--.*?-->/g, "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").replace(/ ([.,:)])/g, "$1");
  return { text, title: body.match(/title="(Close this auction[^"]*)"/)?.[1] ?? "" };
}

test("the band: an auction without its rank says so, and to check first which riven it is for", () => {
  const b = band(sold(), [auction({ rank: null })]);
  assert.match(b.text, /\(100p, rank not given\)/);
  assert.match(b.text, /Check first which riven it is for/);
  assert.match(b.text, /Braton Crita-hexacan \(rank 0\): sold in game to Buyer1/, "the sold riven's rank, to compare with");
  assert.doesNotMatch(b.text, /its auction is still up/, "not said to be this riven's");
  assert.match(b.title, /rank isn't checked/);
  assert.match(b.text, /Close auction/, "the one click stays");
});

test("the band: an auction at another rank shows it, whatever the reason it was told for", () => {
  for (const why of ["its rank in the game (0) isn't the auction's (8)", "Mark sales sold from the game is off"]) {
    const b = band(sold({ why }), [auction({ rank: 8 })], "on Orders");
    assert.match(b.text, /\(100p, rank 8\)/);
    assert.match(b.text, /Check first which riven it is for/);
  }
  // The game's log gave no rank for the riven sold: nothing to compare with.
  const b = band(sold({ rank: null }), [auction()]);
  assert.match(b.text, /\(rank not logged\)/);
  assert.match(b.text, /\(100p, rank 0\)/);
  assert.match(b.text, /Check first/);
});

test("the band: at the rank of the riven sold, and with several auctions, it reads as before", () => {
  const same = band(sold({ why: "Mark sales sold from the game is off" }), [auction()]);
  assert.match(same.text, /Braton Crita-hexacan: sold in game to Buyer1, its auction is still up \(100p\)\. Not closed by MyOrbiter/);
  assert.doesNotMatch(same.text, /Check first|rank/);
  assert.doesNotMatch(same.title, /rank/);
  const two = band(sold({ auctions: ["a1", "a2"] }), [auction({ rank: null }), auction({ id: "a2" })]);
  assert.match(two.text, /2 of your auctions fit it/);
  assert.match(two.text, /Take down the right one below/);
  assert.doesNotMatch(two.text, /Check first/);
});

test("the notice: with no rank, or another one, it says to check first and offers no one click", () => {
  for (const [rank, a] of [[0, null], [0, 8], [8, 0], [null, 0]] as const) {
    const body = R.rivenLeftUp?.("Buyer1", "the reason", [auction({ rank: a })], rank);
    assert.equal(body, "You gave it to Buyer1. MyOrbiter didn't close an auction of that name: the reason. Check on Orders which riven the auction is for before closing it.", `${rank} ${a}`);
  }
  assert.equal(R.rivenLeftUp("Buyer1", "the reason", [auction()], 0), "You gave it to Buyer1. MyOrbiter didn't close its auction: the reason. Close it in one click on Orders or Rivens.");
  assert.equal(R.rivenLeftUp("Buyer1", "the reason", [auction({ rank: null }), auction({ id: "a2" })], 0), "You gave it to Buyer1. MyOrbiter didn't close an auction for it: the reason. Close the right one on Orders.");
});

test("the read just before closing: only a missing rank is told as one", () => {
  const why = (a: MyAuction | undefined) => R.changedWhy?.(meta, a, NAME);
  assert.equal(why(auction({ rank: null })), "warframe.market gave it without its rank just before closing");
  const changed = "the auction changed before it could be closed";
  assert.equal(why(auction({ rank: 3 })), changed);
  assert.equal(why(auction({ rank: null, name: "visi-critatis" })), changed, "another riven now: that is the change");
  assert.equal(why(undefined), changed);
});

test("App takes both notices' words from there, the second by the auction as that last read gave it", () => {
  const app = readFileSync("src/App.svelte", "utf8");
  assert.match(app, /rivenLeftUp\(t\.partner, v\.why, v\.auctions, item\.rank\)/);
  assert.match(app, /last = list\.find\(\(a\) => a\.id === id\) \?\? last;\n\s+return stillToClose\(meta, list, id, item\.name, item\.rank\);/);
  assert.match(app, /changedWhy\(meta, last, item\.name\)/);
  assert.match(app, /rivenLeftUp\(t\.partner, why, \[last\], item\.rank\)/);
});

test("the band: once one of several fitting auctions is gone, the other isn't offered for closing, and it says why", () => {
  const r = sold({ auctions: ["a1", "a2"], why: "more than one of your auctions fits it" });
  // Gone from the list, or there as closed: the player took down the one they sold.
  for (const mine of [[auction({ id: "a2" })], [auction({ closed: true }), auction({ id: "a2" })]]) {
    const b = band(r, mine);
    assert.doesNotMatch(b.text, /Close auction/, "the other may be the riven still held");
    assert.equal(b.title, "");
    assert.doesNotMatch(b.text, /its auction is still up|an auction of that name is still up/);
    assert.match(b.text, /1 of the 2 auctions that fit it is gone, so MyOrbiter counts this sale as settled/);
    assert.match(b.text, /may be for a riven you still have, so closing it isn't offered here\. If it is for the riven you sold, take it down below\./);
    assert.match(b.text, /Keep it up/, "and it can be put away");
  }
  assert.match(band(r, [auction({ id: "a2" })], "on Orders").text, /take it down on Orders\./);
  // Three that fitted, one gone: still no guess, and no word to take down another.
  const three = band(sold({ auctions: ["a1", "a2", "a3"] }), [auction({ id: "a2" }), auction({ id: "a3" })]);
  assert.match(three.text, /1 of the 3 auctions that fit it is gone/);
  assert.doesNotMatch(three.text, /Close auction|Take down the right one/);
  // All gone: nothing left to say.
  assert.doesNotMatch(band(r, []).text, /sold in game/);
  // Both still up, and one auction from the start: as before.
  assert.match(band(r, [auction(), auction({ id: "a2" })]).text, /2 of your auctions fit it.*Take down the right one below/);
  assert.match(band(sold(), [auction()]).text, /Close auction/);
});

test("a close that was never sent is told as not closed, not as one that failed", () => {
  // The read just before closing stopped it: recorded as told. Only a close that was sent and
  // refused is recorded as failed (the catch below it).
  const app = readFileSync("src/App.svelte", "utf8");
  const unsent = app.slice(app.indexOf('const why = r === "changed"'), app.indexOf("nothing sent (${why})"));
  assert.match(unsent, /setRivenSold\(settings\.market\.rivenSold, base, "told", why\)/);
  assert.doesNotMatch(unsent, /"failed"/);
  const b = band(sold({ why: "warframe.market gave it without its rank just before closing" }), [auction({ rank: null })]);
  assert.match(b.text, /Not closed by MyOrbiter: warframe\.market gave it without its rank just before closing\./);
  assert.doesNotMatch(b.text, /Closing it failed/);
  assert.match(band(sold({ state: "failed", why: "warframe.market answered 500" }), [auction()]).text, /Closing it failed: warframe\.market answered 500\./);
});

test("Mark sales sold from the game: its words say to check first when the ranks don't agree", () => {
  assert.match(AUTO_TRADES_LINE, /When just one auction fits, one click closes it; if its rank and the riven's don't agree, or one isn't known, check first which riven it is for\.$/);
  assert.doesNotMatch(AUTO_TRADES_LINE, /you are told, with one click to close it/, "not with several, nor without a word of doubt");
});

/** The band's words for a list of riven sales, each riven's line by itself. */
function lines(list: R.RivenSold[], mine: MyAuction[]) {
  rivens.mine = mine;
  const { body } = render(RivenSoldBand, { props: { list } });
  return [...body.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((m) => m[1].replace(/<!--.*?-->/g, "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").replace(/ ([.,:)])/g, "$1"));
}
const MORE = "the trade held more than one riven";
const SETTLED = /counts this sale as settled/;

test("the band: two rivens of one name sold in one trade, one auction gone: the other is the second one's, still up", () => {
  const two = sold({ auctions: ["a1", "a2"], why: MORE, given: 2 });
  const [left] = lines([two], [auction({ id: "a2" })]);
  assert.doesNotMatch(left, SETTLED);
  assert.match(left, /its auction is still up \(100p\)\. Not closed by MyOrbiter: the trade held more than one riven\./);
  assert.match(left, /Close auction/);
  // As the settings bring it back after a restart.
  assert.deepEqual(lines(R.rivenSoldOf(JSON.parse(JSON.stringify([two]))), [auction({ id: "a2" })]), [left]);
  // A third auction of that name: with one gone, one of the two still up is for the second riven, and which isn't known.
  const three = sold({ auctions: ["a1", "a2", "a3"], why: MORE, given: 2 });
  const [either] = lines([three], [auction({ id: "a2" }), auction({ id: "a3" })]);
  assert.match(either, /2 of your auctions fit it.*Take down the right one below/);
  assert.doesNotMatch(either, /Close auction|settled/);
  // With two gone both are accounted for, and the third may be a riven still held.
  const [kept] = lines([three], [auction({ id: "a3" })]);
  assert.match(kept, /2 of the 3 auctions that fit it are gone, so MyOrbiter counts this sale as settled/);
  assert.doesNotMatch(kept, /Close auction/);
});

test("the band: two trades, a riven of that name sold in each while both auctions were up: one auction gone settles neither", () => {
  const first = sold({ auctions: ["a1", "a2"], why: "more than one of your auctions fits it" });
  const second = { ...first, trade: "1|20" };
  for (const l of lines([second, first], [auction({ id: "a2" })])) {
    assert.doesNotMatch(l, SETTLED);
    assert.match(l, /its auction is still up.*Close auction/);
  }
  assert.equal(lines([second, first], [auction({ id: "a2" })]).length, 2);
  // The second sold once the first's auction was down, and closed by MyOrbiter itself: the one left is the first's.
  const closed = sold({ trade: "1|20", auctions: ["a2"], state: "closed", why: undefined });
  assert.match(lines([closed, first], [auction()])[0], /its auction is still up.*Close auction/);
  // Put away by the player, of another name, or fitting an auction this one doesn't: it says nothing of this sale's.
  for (const other of [{ ...second, state: "kept" as const }, { ...second, riven: "Braton Visi-critatis" }, { ...second, auctions: ["a2", "a3"] }, { ...second, state: "none" as const, auctions: [] }])
    assert.ok(lines([other, first], [auction({ id: "a2" })]).some((l) => SETTLED.test(l)), JSON.stringify(other));
});

test("how many rivens of that name a trade gave, kept with the sale when more than one", () => {
  const item = (name: string, count = 1, riven = true) => ({ name, rank: 0, count, riven });
  const trade = (...offered: ReturnType<typeof item>[]) => ({ offered }) as never;
  assert.deepEqual(R.givenAlike(trade(item(NAME), item(NAME)), item(NAME)), { given: 2 });
  assert.deepEqual(R.givenAlike(trade(item(NAME, 2)), item(NAME)), { given: 2 });
  assert.deepEqual(R.givenAlike(trade(item(NAME), item("Braton Visi-critatis"), item("Example Part", 3, false)), item(NAME)), {});
  assert.match(readFileSync("src/App.svelte", "utf8"), /partner: t\.partner, \.\.\.givenAlike\(t, item\) \};/);
  // A damaged count is left out.
  for (const given of [1, 0, -2, 1.5, "2", null]) assert.ok(!("given" in R.rivenSoldOf([{ ...sold(), given }])[0]), String(given));
});
