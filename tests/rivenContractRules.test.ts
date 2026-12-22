// Putting a riven up as a contract: refused before anything is read or sent under Mastery Rank 8
// (the wiki's Trading page), and refused at 50 contracts up unless a patron (warframe.market's own
// message, "Only patrons can have more than 50 auctions.").
import "./support/runes";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { market } from "../src/lib/backend";
import type { AuctionItem } from "../src/lib/core/rivens";

globalThis.fetch = (() => {
  throw new Error("no network in tests");
}) as never;
const { rivens } = await import("../src/lib/rivenStore.svelte");
const real = { ...market };
let reads = 0;
let creates = 0;
beforeEach(() => {
  Object.assign(market, real);
  rivens.mine = [];
  rivens.mineAt = null;
  rivens.mineError = null;
  Object.assign(rivens as unknown as object, { unchecked: false, sending: [], notFound: [] });
  reads = 0;
  creates = 0;
  market.createAuction = (async () => void creates++) as never;
});

const item: AuctionItem = { type: "riven", weapon_url_name: "braton", name: "visi-critatis", attributes: [{ url_name: "critical_chance", value: 150.5, positive: true }], re_rolls: 2, mastery_level: 8, mod_rank: 0, polarity: "madurai" };
/** `n` of your other rivens up (each its own weapon), and `closed` closed ones. */
const up = (n: number, closed = 0) => {
  market.myAuctions = (async () => {
    reads++;
    return Array.from({ length: n + closed }, (_, i) => ({
      id: `a${i}`, starting_price: 100, buyout_price: 100, visible: true, closed: i >= n, note_raw: "", minimal_reputation: 0,
      item: { ...item, weapon_url_name: `weapon${i}` },
    }));
  }) as never;
};

test("Mastery Rank 7: refused before any read or send; 8 and 9 go; unknown goes", async () => {
  up(0);
  await assert.rejects(rivens.sell(item, 100, 100, "", 0, [], { masteryRank: 7 }), { message: "Not put up: trading rivens needs Mastery Rank 8, and yours is 7." });
  assert.deepEqual([reads, creates], [0, 0]);
  for (const mr of [8, 9, null]) {
    rivens.mineAt = null;
    await rivens.sell(item, 100, 100, "", 0, [], { masteryRank: mr });
  }
  assert.equal(creates, 3);
});

test("50 contracts: 49 up, one more goes; 50 or 51 up, refused with nothing sent; closed ones don't count", async () => {
  up(49, 5);
  await rivens.sell(item, 100, 100, "", 0, [], { masteryRank: 16 });
  assert.equal(creates, 1);
  for (const n of [50, 51]) {
    rivens.mineAt = null;
    up(n);
    await assert.rejects(rivens.sell(item, 100, 100, "", 0, [], { masteryRank: 16 }), { message: `Not put up: warframe.market allows 50 contracts at once (only patrons can have more), and you have ${n} up: close one first.` });
  }
  assert.equal(creates, 1);
});

test("50 contracts: a patron's account puts the 51st up", async () => {
  up(50);
  await rivens.sell(item, 100, 100, "", 0, [], { masteryRank: 16, patron: true });
  assert.equal(creates, 1);
});
