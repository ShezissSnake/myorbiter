// The listing form's last read before it sends (marketStore.svelte.ts › submitDraft): with no read
// kept nothing is sent, a price typed lands after an automatic one already on its way, and the
// player's Mastery Rank reaches the last check.
// Every market call is replaced; nothing reaches the network.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { h, mkt, order, seller, settings } from "./support/pass";
import { market, type Platform } from "../src/lib/backend";
import { buildModel, type Model } from "../src/lib/core/model";
import type { MyOrder } from "../src/lib/core/market";

/** No inventory read (overlay only, a console): nothing can be counted, what's typed goes. */
const unread = { observedAt: null, inventoryByBase: new Map(), partByName: new Map(), price: () => null, priceMax: () => null, relicPrice: () => null } as unknown as Model;
type Change = { quantity?: number; platinum?: number };
const sent: Change[] = [];
beforeEach(() => {
  sent.length = 0;
  mkt.editing.clear();
  mkt.draftError = null;
  mkt.draftDone = null;
  mkt.bulk = null;
  mkt.books = {};
  mkt.masteryRank = null;
  market.update = (async (id: string, c: Change) => {
    sent.push(c);
    h.mine = h.mine.map((o) => (o.id === id ? { ...o, ...c } : o));
  }) as never;
});

/** Lets every queued promise and zero timer run: nothing here waits on real time. */
const drain = async () => {
  for (let i = 0; i < 50; i++) await new Promise((r) => setTimeout(r, 0));
};

test("copies added while sales keep being marked: with no read of the listings kept, nothing is sent", async () => {
  const l = order(40, "kept1", { quantity: 5 });
  const other = order(40, "kept2", { quantity: 9 });
  const s = settings({});
  mkt.rules = s;
  mkt.model = unread;
  mkt.items = [h.it];
  h.mine = [l];
  await mkt.refresh(s);
  await mkt.startListing(unread, "It", { quantity: 2 });
  assert.ok(mkt.draft, mkt.draftError ?? "the form is open");
  mkt.draft.quantity = 2;
  mkt.draft.platinum = 40;
  h.mine = [l, other];
  await mkt.refresh(s);
  market.close = (async () => {}) as never;
  const read = market.myOrders;
  market.myOrders = async () => {
    const got = await read();
    void mkt.sold(mkt.orders.find((o) => o.id === other.id)!, 1);
    return got;
  };
  await mkt.submitDraft();
  assert.deepEqual(sent, []);
  assert.match(mkt.draftError ?? "", /kept changing/);
});

test("a price typed in the form lands after an automatic one already on its way, never before", async () => {
  const l: MyOrder = order(40, "typed1");
  h.book = [seller(35), seller(35), seller(35)];
  const s = settings({ "it||": 40 });
  mkt.rules = s;
  mkt.model = unread;
  mkt.items = [h.it];
  h.mine = [l];
  await mkt.refresh(s);
  await mkt.startListing(unread, "It", { quantity: 0 });
  assert.ok(mkt.draft, mkt.draftError ?? "the form is open");
  mkt.draft.quantity = 0;
  mkt.draft.platinum = 50;
  // The pass's own change is held on its way until the form has had every chance to overtake it.
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  const plain = market.update;
  market.update = (async (id: string, c: Change, on: Platform) => {
    if (c.platinum === 35) await held;
    return plain(id, c, on);
  }) as never;
  mkt.books = {};
  const pass = mkt.reprice(unread, s, true, true);
  await drain();
  const saving = mkt.submitDraft();
  await drain();
  release();
  await saving;
  await pass;
  assert.deepEqual(sent.map((c) => c.platinum), [35, 50]);
  assert.equal(h.mine[0].platinum, 50);
});

/** A read of the game with two veiled rivens in it and something mastered (a whole read), taken `ago` before now. */
const readWithRivens = (ago: number) =>
  buildModel({
    observed_at: Math.floor((Date.now() - ago) / 1000),
    inventory: [
      { item_id: "/Lotus/Upgrades/Mods/Randomized/RawRifleRandomMod", name: "Rifle Riven Mod", category: "mod", quantity: 2, mastered: false, image_name: null, rank: null, max_rank: null },
      { item_id: "/W/Example", name: "Example Weapon", category: "weapon", quantity: 1, mastered: true, image_name: null, rank: null, max_rank: null },
    ],
    catalog: [{ uniqueName: "/W/Example", name: "Example Weapon", category: "Primary", masterable: true }],
    relics: [],
    prices: { prices: {}, trade_rate: {} },
  } as never);
const noRead = () => buildModel({ observed_at: null, inventory: [], catalog: [], relics: [], prices: { prices: {}, trade_rate: {} } } as never);
/** The form for one veiled riven at 40p, sent with `masteryRank` saved, on `platform`: what was created, and what the form said after. */
async function sendVeiled(m: Model, masteryRank: number, platform: Platform = "pc") {
  h.it = { ...h.it, name: "Rifle Riven Mod (Veiled)", tags: ["mod", "riven_mod"] };
  mkt.items = [h.it];
  // Sell veiled rivens is on: the keep rules hold none back.
  mkt.rules = settings({}, { platform, sellable: { veiledRivens: true, relicsWorthSelling: false, saveForSets: false } });
  mkt.masteryRank = masteryRank;
  mkt.draftError = null;
  const made: unknown[] = [];
  market.create = (async (c: unknown) => {
    made.push(c);
    return order(40, "new");
  }) as never;
  await mkt.startListing(m, h.it.name, { quantity: 1 });
  assert.ok(mkt.draft, mkt.draftError ?? "the form is open");
  mkt.draft.platinum = 40;
  await mkt.submitDraft();
  return { made: made.length, said: mkt.draftError };
}
const OLD_RANK = "Trading rivens needs Mastery Rank 8, and yours was 5 when it was last read from the game. Without a recent, whole inventory read MyOrbiter can't tell whether you have ranked up since: go ahead only if you have reached Mastery Rank 8.";

test("the player's Mastery Rank reaches the form: under 8, read with a recent whole inventory, a veiled riven isn't listed by hand either", async () => {
  const fresh = readWithRivens(60_000);
  const under = await sendVeiled(fresh, 5);
  assert.equal(under.made, 0);
  assert.match(under.said ?? "", /Trading rivens needs Mastery Rank 8, and yours is 5/);
  assert.equal(mkt.rankWarning(fresh, h.it), null, "refused, not warned of");
  assert.deepEqual(await sendVeiled(fresh, 8), { made: 1, said: null });
  assert.equal(mkt.rankWarning(fresh, h.it), null);
});

test("a Mastery Rank read long ago doesn't stop the form: with an inventory read 60 days old, or none, the veiled riven goes up, warned of first", async () => {
  for (const m of [readWithRivens(60 * 86_400_000), noRead()]) {
    assert.deepEqual(await sendVeiled(m, 5), { made: 1, said: null });
    assert.equal(mkt.rankWarning(m, h.it), OLD_RANK);
  }
});

test("on a console the saved Mastery Rank doesn't stop the form, and the form says nothing of it", async () => {
  // A rank saved on PC before the move: the settings keep it, and there is no inventory read here.
  assert.deepEqual(await sendVeiled(noRead(), 5, "xbox"), { made: 1, said: null });
  assert.equal(mkt.rankWarning(noRead(), h.it), null);
});
