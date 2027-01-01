// Putting a riven up as a contract: refused before anything is read or sent under Mastery Rank 8
// (the wiki's Trading page), and refused at 50 contracts up unless a patron (warframe.market's own
// message, "Only patrons can have more than 50 auctions."). The rank Sell is held to is the saved one
// only where it came with a recent, whole inventory read on PC: an older one warns, and the riven
// goes up.
import "./support/runes";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { defaultMarketSettings, market } from "../src/lib/backend";
import { buildModel } from "../src/lib/core/model";
import { rivenDoubt } from "../src/lib/core/tradeRules";
import type { AuctionItem } from "../src/lib/core/rivens";

globalThis.fetch = (() => {
  throw new Error("no network in tests");
}) as never;
const { rivens } = await import("../src/lib/rivenStore.svelte");
const { mkt } = await import("../src/lib/marketStore.svelte");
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

/** A whole read of the game (something mastered in it), taken `ago` before now; null: no read at all. */
const read = (ago: number | null) =>
  buildModel({
    observed_at: ago == null ? null : Math.floor((Date.now() - ago) / 1000),
    inventory: ago == null ? [] : [{ item_id: "/W/Example", name: "Example Weapon", category: "weapon", quantity: 1, mastered: true, image_name: null, rank: null, max_rank: null }],
    catalog: [{ uniqueName: "/W/Example", name: "Example Weapon", category: "Primary", masterable: true }],
    relics: [],
    prices: { prices: {}, trade_rate: {} },
  } as never);

test("a Mastery Rank of 7 read long ago doesn't stop Sell: only one that came with a recent whole read on PC does, and the form warns of the other", async () => {
  up(0);
  const rules = mkt.rules;
  try {
    mkt.rules = defaultMarketSettings();
    // A read ten minutes old: the rank is the player's now, and Sell is held to it.
    const now = mkt.handRank(read(600_000), 7);
    assert.deepEqual(now, { sure: 7, unsure: null });
    await assert.rejects(rivens.sell(item, 100, 100, "", 0, [], { masteryRank: now.sure }), { message: "Not put up: trading rivens needs Mastery Rank 8, and yours is 7." });
    assert.equal(rivenDoubt(now.unsure), null, "nothing to warn of: it is refused");
    // A read 60 days old, and no read at all: the rank may be an old one. It goes up, and the form says so first.
    for (const model of [read(60 * 86_400_000), read(null)]) {
      const old = mkt.handRank(model, 7);
      assert.deepEqual(old, { sure: null, unsure: 7 });
      rivens.mineAt = null;
      await rivens.sell(item, 100, 100, "", 0, [], { masteryRank: old.sure });
      assert.equal(rivenDoubt(old.unsure), "Trading rivens needs Mastery Rank 8, and yours was 7 when it was last read from the game. Without a recent, whole inventory read MyOrbiter can't tell whether you have ranked up since: go ahead only if you have reached Mastery Rank 8.");
    }
    assert.equal(creates, 2);
    assert.equal(rivenDoubt(mkt.handRank(read(null), 8).unsure), null, "at the rank there is nothing to say");
    // On a console no rank is used, and nothing is said.
    mkt.rules = { ...defaultMarketSettings(), platform: "xbox" };
    assert.deepEqual(mkt.handRank(read(600_000), 7), { sure: null, unsure: null });
  } finally {
    mkt.rules = rules;
  }
  // The page hands Sell that rank, and shows that warning in its form.
  const page = readFileSync(new URL("../src/lib/tabs/Rivens.svelte", import.meta.url), "utf8");
  assert.match(page, /rivens\.sell\([^\n]*\{ masteryRank: mkt\.handRank\(model, settings\.game\.masteryRank, rankAt\)\.sure, /);
  assert.match(page, /const oldRank = \$derived\(rivenDoubt\(mkt\.handRank\(model, settings\.game\.masteryRank, rankAt\)\.unsure\)\);/);
  assert.match(page, /\{#if oldRank\}<span class="warn-text small hint" role="status">\{oldRank\}<\/span>\{\/if\}/);
});
