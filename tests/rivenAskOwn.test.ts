// What a riven's card says of similar rivens where the player's own auction can't be told from
// them: prices kept on disk (no ids), signed out, and a failed read of the player's auctions. It
// is counted then, so nothing may call it someone else's.
import "./support/runes";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { market } from "../src/lib/backend";
import { checkOthers, listedFigures, rivenAsk, sellHint, sellNote, similarAsks, similarAsksAll } from "../src/lib/core/rivenAsk";
import { packPrices, unpackPrices, type RivenAuction } from "../src/lib/core/rivens";

globalThis.fetch = (() => {
  throw new Error("no network in tests");
}) as never;
const { rivens } = await import("../src/lib/rivenStore.svelte");
const real = { ...market };
const listing = (id: string, price: number) => ({ id, price, attributes: [] }) as unknown as RivenAuction;
const answer = (...ids: string[]) => ids.map((id) => ({ id, starting_price: 480, buyout_price: 480, visible: true, closed: false, item: { type: "riven", weapon_url_name: "hek", name: "toxican", attributes: [], re_rolls: 1, mastery_level: 10, mod_rank: 0, polarity: "madurai" } }));
beforeEach(() => {
  Object.assign(market, real);
  rivens.forgetMine();
});

/** The ids the page leaves out (Rivens' `own`). */
const own = () => new Set(rivens.mine.map((a) => a.id));
const est = { mid: 200, lo: 150, hi: 260 };
/** Every sentence the card, its figures and the Sell form say of these listings. */
function said(listed: RivenAuction[]): string {
  const c = checkOthers(listed, own());
  const out: (string | null | undefined)[] = [];
  for (const e of [est, null]) {
    const a = rivenAsk(e, c, 2);
    out.push(a.basis, a.apart, sellNote(5000, { ...a, apart: null }, c, 2), sellHint(e, c, 0));
  }
  out.push(similarAsks(c), similarAsksAll([c]), similarAsksAll([c, c]));
  for (const f of listedFigures("Hek", c, c, 2)) out.push(f.label, f.none, f.how);
  return out.filter(Boolean).join(" | ");
}
const OTHERS = /\bothers?\b|nobody else|than yours/i;
const lists = [[listing("mine", 480)], [listing("mine", 480), listing("a", 500), listing("b", 520)]];

test("read and among the listings: left out, and the rest are others'", async () => {
  market.myAuctions = (async () => answer("mine")) as never;
  assert.equal(await rivens.loadMine(), true);
  assert.match(said(lists[0]), /nobody else lists one with the same two best stats/);
  assert.match(said(lists[0]), /no others/);
  assert.match(said(lists[1]), /the cheapest others with/i);
  assert.match(said(lists[1].slice(0, 2)), /the only other one with/i);
  assert.match(said(lists[1]), /Any other Hek riven, cheapest listed/);
  assert.match(said(lists[1]), /the dearer of the two others/);
  assert.match(said(lists[1]), /what other similar ones are listed for \(asking\)/);
  assert.match(said(lists[1]), /What other similar ones are listed for \(asking, not sold\)/);
});

test("prices kept from before a restart have no ids: the player's own may be among them, so none are called others'", async () => {
  market.myAuctions = (async () => answer("mine")) as never;
  await rivens.loadMine();
  for (const l of lists) {
    const kept = unpackPrices(packPrices(l));
    assert.equal(checkOthers(kept, own()).count, l.length, "still counted");
    assert.doesNotMatch(said(kept), OTHERS);
  }
  assert.match(said(unpackPrices(packPrices(lists[1]))), /Any Hek riven, cheapest listed/);
  assert.match(said(unpackPrices(packPrices(lists[0]))), /Far apart: the estimate is 200p, but the only one with the same two best stats asks 480p/);
});

test("several prices added up, the player's own left out of some: not all are called others'", async () => {
  market.myAuctions = (async () => answer("mine")) as never;
  await rivens.loadMine();
  const out = checkOthers(lists[1], own());
  const kept = checkOthers(unpackPrices(packPrices(lists[1])), own());
  assert.equal(similarAsksAll([out, kept]), "What similar ones are listed for (asking, not sold), your own left out where MyOrbiter can tell");
  assert.equal(similarAsksAll([kept, kept]), "What similar ones are listed for (asking, not sold)");
  const page = readFileSync(new URL("../src/lib/tabs/Rivens.svelte", import.meta.url), "utf8");
  assert.match(page, /how: similarAsks\(pricesOf\(/);
  assert.match(page, /note=\{`\$\{similarAsksAll\(priced\)\}, /);
});

test("signed out: the list of the player's auctions is forgotten, and none are called others'", async () => {
  market.myAuctions = (async () => answer("mine")) as never;
  await rivens.loadMine();
  rivens.forgetMine();
  for (const l of lists) assert.doesNotMatch(said(l), OTHERS);
});

test("a first read of the player's auctions that failed: none are called others'", async () => {
  market.myAuctions = (async () => {
    throw new Error("timed out");
  }) as never;
  assert.equal(await rivens.loadMine(), false);
  assert.ok(rivens.mineError);
  for (const l of lists) assert.doesNotMatch(said(l), OTHERS);
});

test("signed in with none of the player's among the listings: the plain words", async () => {
  market.myAuctions = (async () => answer("elsewhere")) as never;
  await rivens.loadMine();
  for (const l of [...lists, []]) assert.doesNotMatch(said(l), OTHERS);
  assert.match(said([]), /No price to go by: none with the same two best stats is listed/);
});
