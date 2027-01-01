// warframe.market's Prisma Shade Set hands over two things it also sells, or may sell, by themselves:
// the Prisma Shade and its Prisma Burst Laser. The never-sell list reaches across the three, their
// copies are counted once, and the listing form opens for the one picked though the Shade and the set
// share a game path. Listings are made up; nothing reaches the network.
import "./support/runes";
import { test } from "node:test";
import assert from "node:assert/strict";
import { market } from "../src/lib/backend";
import { neverHeld, neverTest, neverWhy } from "../src/lib/core/bulk";
import { guardListing, spareNow, spareLine, tooManyLine } from "../src/lib/core/listGuard";
import { findItem, heldFor, indexItems, overListed, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { buildModel } from "../src/lib/core/model";
import type { GearCopy } from "../src/lib/core/notNeeded";
import { defaultSparesRules, withNeverSell } from "../src/lib/core/sparesRules";
import type { Bundle, CatalogItem } from "../src/lib/core/types";
import { holdWords, usedOf, usedWhy } from "../src/lib/core/usedCopy";

globalThis.fetch = (() => {
  throw new Error("test: no network");
}) as never;
const { mkt } = await import("../src/lib/marketStore.svelte");

const SHADE = "/Lotus/Types/Sentinels/SentinelPowersuits/PrismaShadePowerSuit";
const LASER = "/Lotus/Types/Sentinels/SentinelWeapons/PrismaBurstLaserPistol";
const it = (id: string, name: string, gameRef: string | null, tags: string[]) => ({ id, slug: name.toLowerCase().replaceAll(" ", "_"), gameRef, name, maxRank: null, subtypes: null, tags }) as unknown as MarketItem;
const shade = it("shade", "Prisma Shade", SHADE, ["sentinel"]);
const laser = it("laser", "Prisma Burst Laser", LASER, ["weapon"]);
const set = it("set", "Prisma Shade Set", SHADE, ["sentinel", "set"]);
const other = it("other", "Prisma Gorgon", "/Lotus/Weapons/PrismaGorgon", ["weapon"]);
const all = [shade, laser, set, other];
const index = indexItems(all);

const catalog = [
  { uniqueName: SHADE, name: "Prisma Shade", category: "Sentinels", productCategory: "Sentinels", masterable: true, tradable: true },
  { uniqueName: LASER, name: "Prisma Burst Laser", category: "Sentinels", productCategory: "SentinelWeapons", masterable: true, tradable: false },
  { uniqueName: other.gameRef, name: other.name, category: "Primary", productCategory: "LongGuns", masterable: true, tradable: true },
] as CatalogItem[];
/** `shades` and `lasers` held, the first `usedShades` and `usedLasers` of them used. */
const held = (shades: number, lasers: number, usedShades = 0, usedLasers = 0) => {
  const copies = (type: string, s: string, n: number, used: number): GearCopy[] => Array.from({ length: n }, (_, i) => ({ type, f: 0, p: 0, s, ...(i < used ? { x: 9 } : {}) }));
  const rows = [[SHADE, "Prisma Shade", shades], [LASER, "Prisma Burst Laser", lasers], [other.gameRef, other.name, 1]] as const;
  return buildModel(
    { observed_at: Math.floor(Date.now() / 1000), inventory: rows.filter((r) => r[2]).map(([item_id, name, quantity]) => ({ item_id, name, category: "weapon", quantity, mastered: true, image_name: null, rank: null, max_rank: null })), catalog, relics: [], prices: null } as unknown as Bundle,
    undefined, null, null, null, null, [...copies(SHADE, "Sentinels", shades, usedShades), ...copies(LASER, "SentinelWeapons", lasers, usedLasers)],
  );
};
type M = ReturnType<typeof held>;
const never = (x: MarketItem) => withNeverSell(defaultSparesRules(), { id: x.id, name: x.name, cat: "gear" } as never);
const up = (x: MarketItem, quantity = 1, more: Partial<MyOrder> = {}): MyOrder => ({ id: `o-${x.id}`, itemId: x.id, type: "sell", platinum: 45, quantity, rank: null, subtype: null, visible: true, updatedAt: null, ...more });
const list = (m: M, x: MarketItem, quantity = 1, listed: MyOrder[] = [], rules = defaultSparesRules(), at: typeof index | null = index) =>
  guardListing({ model: m, index: at, rules, fullMode: true } as never, { item: x, rank: null, subtype: null, quantity, platinum: 45, manual: true, listed });
const why = (r: ReturnType<typeof list>) => (r.ok ? "" : r.why);
const one = { rank: null, subtype: null };

// ------------------------------------------------------------------ never-sell across the three

const empty = buildModel({ observed_at: null, inventory: [], catalog: [], relics: [], prices: null } as unknown as Bundle);
for (const [on, holds, goes] of [
  [shade, [shade, set], [laser, other]],
  [laser, [laser, set], [shade, other]],
  [set, [set, shade, laser], [other]],
] as const)
  for (const [state, m, at] of [["read", held(2, 2), index], ["no market list", held(2, 2), null], ["no inventory or item data", empty, index]] as const)
    test(`${on.name} on the never-sell list holds back every listing that hands it over (${state})`, () => {
      for (const x of holds) {
        const r = list(m, x, 1, [], never(on), at);
        assert.equal(r.ok, false, x.name);
        assert.match(why(r), /never-sell list/);
        assert.ok(neverTest(never(on), m, at)(x), `the form and the pages say so: ${x.name}`);
      }
      for (const x of goes) assert.equal(list(m, x, 1, [], never(on), at).ok, true, x.name);
    });

test("what holds it is named, for Sell again to take off, before anything is read too", () => {
  for (const m of [held(1, 1), null]) {
    const h = neverHeld(never(shade), m, index, set)!;
    assert.deepEqual([h.self, h.by.map((b) => b.id)], [false, ["shade"]]);
    assert.equal(neverWhy(h), "Prisma Shade is on your never-sell list (Sell spares): a set with it inside isn't sold either");
    assert.equal(neverWhy(neverHeld(never(set), m, index, laser)!), "Prisma Shade Set is on your never-sell list (Sell spares): its parts aren't sold on their own either");
  }
});

// ------------------------------------------------------------------ one game path, two items

for (const [order, items] of [["the set last", [shade, set, laser]], ["the Shade last", [set, shade, laser]]] as const)
  test(`the listing form opens for the one picked, the Shade or its set (${order} in the market's list)`, async () => {
    const idx = indexItems([...items]);
    assert.equal(findItem(idx, "Prisma Shade", SHADE)?.id, "shade");
    assert.equal(findItem(idx, "Prisma Shade Set", SHADE)?.id, "set");
    assert.ok(["shade", "set"].includes(findItem(idx, "A name the market doesn't have", SHADE)!.id), "by its path as before");
    assert.equal(findItem(idx, "Prisma Burst Laser", SHADE)?.gameRef, SHADE, "the path still goes before another item's name");
    const real = { ...market };
    try {
      market.items = async () => [...items];
      market.book = (async () => []) as never;
      Object.assign(mkt, { items: [...items], orders: [], account: { linked: true, backing: "keyring", profile: { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true }, error: null } });
      for (const x of [shade, set]) {
        await mkt.startListing(held(1, 1), x.name, { unique: x.gameRef });
        assert.equal(mkt.draft?.itemId, x.id, x.name);
        mkt.closeDraft();
      }
    } finally {
      Object.assign(market, real);
    }
  });

// ------------------------------------------------------------------ copies counted once

test("one never-used Shade isn't up both by itself and in a set, a hidden listing counted too", () => {
  const m = held(1, 1);
  for (const visible of [true, false]) {
    assert.equal(why(list(m, shade, 1, [up(set, 1, { visible })])), "Didn't list Prisma Shade: You hold 1, 1 inside your Prisma Shade Set listing");
    assert.equal(why(list(m, set, 1, [up(shade, 1, { visible })])), "Didn't list Prisma Shade Set: You hold 1 Prisma Shade, 1 Prisma Shade listed on its own");
    assert.equal(why(list(m, set, 1, [up(laser, 1, { visible })])), "Didn't list Prisma Shade Set: You hold 1 Prisma Burst Laser, 1 Prisma Burst Laser listed on its own");
    assert.equal(list(m, laser, 1, [up(set, 1, { visible })]).ok, false);
  }
  assert.equal(list(m, shade, 1, [up(laser)]).ok, true, "a Burst Laser listed takes no Shade");
  assert.equal(list(m, shade, 1, [up(other)]).ok, true);
});

test("whatever is held and listed, the three never hand over more than may go, and the form says the same", () => {
  for (const [s, l, us, ul] of [[1, 1, 0, 0], [2, 1, 0, 0], [2, 3, 1, 0], [3, 3, 1, 1], [1, 3, 0, 1], [0, 2, 0, 0], [2, 0, 0, 0]]) {
    const m = held(s, l, us, ul);
    for (let a = 0; a <= 2; a++) for (let b = 0; b <= 2; b++) for (let k = 0; k <= 2; k++) {
      const orders = [up(shade, a), up(laser, b), up(set, k)].filter((o) => o.quantity);
      const freeS = s - us - a - k;
      const freeL = l - ul - b - k;
      for (const [x, free] of [[shade, freeS], [laser, freeL], [set, Math.min(freeS, freeL)]] as const) {
        const state = `${x.name}: held ${s}/${l}, used ${us}/${ul}, listed ${a}/${b}/${k}`;
        for (let n = 1; n <= 3; n++) assert.equal(list(m, x, n, orders).ok, n <= free, `${state}, ${n} more`);
        assert.equal(spareNow({ model: m, index } as never, x, null, null, orders)!.free, Math.max(0, free), state);
      }
    }
  }
});

test("the form says where the other copies are", () => {
  const c = { model: held(1, 1), index } as never;
  const now = spareNow(c, shade, null, null, [up(set)])!;
  assert.deepEqual([now.free, now.spare, now.across, now.used], [0, 0, "1 inside your Prisma Shade Set listing", undefined]);
  const inSet = spareNow(c, set, null, null, [])!;
  assert.deepEqual([inSet.free, inSet.across], [1, null]);
  assert.equal(tooManyLine({ available: 1, room: 1, quantity: 2, merging: false, existingQty: null, now: inSet }), "That's more than the 1 you can spare; you hold 1 Prisma Shade.");
  assert.equal(spareLine(0, `, less ${now.across}`, false, now), "You can spare 0, less 1 inside your Prisma Shade Set listing");
});

test("a refusal names the part that runs out first, and a copy of the other listed on its own", async () => {
  // Two Shades with one up by itself, and a single Burst Laser: each leaves one set, and both are why.
  const m = held(2, 1);
  const alone = [up(shade)];
  const WHY = "you hold 1 Prisma Burst Laser, 1 Prisma Shade listed on its own";
  assert.equal(list(m, set, 1, alone).ok, true, "the count stays");
  assert.equal(why(list(m, set, 2, alone)), `Didn't list Prisma Shade Set: Y${WHY.slice(1)}`);
  // The form's two lines, from the draft the store opens.
  const real = { ...market };
  try {
    market.items = async () => [...all];
    market.book = (async () => []) as never;
    Object.assign(mkt, { items: [...all], orders: alone, account: { linked: true, backing: "keyring", profile: { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true }, error: null } });
    await mkt.startListing(m, set.name, { unique: set.gameRef });
    const d = mkt.draft!;
    const now = mkt.spareNow(m, set, null, null)!;
    assert.deepEqual([d.available, now.free, now.spare], [1, 1, 1]);
    assert.equal(spareLine(d.available!, d.spareWhy ?? null, false, now), `You can spare 1 (${WHY})`);
    assert.equal(tooManyLine({ available: 1, room: 1, quantity: 2, merging: false, existingQty: null, now }), `That's more than the 1 you can spare; ${WHY}.`);
    mkt.closeDraft();
  } finally {
    Object.assign(market, real);
    Object.assign(mkt, { orders: [] });
  }
  // The other way round, and with nothing listed only the part held is named.
  assert.equal(why(list(held(1, 2), set, 2, [up(laser)])), "Didn't list Prisma Shade Set: You hold 1 Prisma Shade, 1 Prisma Burst Laser listed on its own");
  assert.equal(why(list(m, set, 2)), "Didn't list Prisma Shade Set: You hold 1 Prisma Burst Laser");
  assert.equal(why(list(held(3, 1), set, 2, alone)), "Didn't list Prisma Shade Set: You hold 1 Prisma Burst Laser", "two Shades are left: the one listed holds nothing back");
  // The part named has the copy listed on its own: a used Shade is said first, as before.
  assert.equal(
    why(list(held(3, 1, 1), set, 2, alone)),
    "Didn't list Prisma Shade Set: 1 of the 3 copies of Prisma Shade you hold was used, and only a never-used copy (no affinity, Forma or Orokin Reactor) can be traded, 1 Prisma Shade listed on its own",
  );
  // Listings that leave fewer sets than the copies held make keep their words.
  assert.equal(why(list(held(2, 2), set, 2, alone)), "Didn't list Prisma Shade Set: You hold 2 copies of Prisma Shade, 1 Prisma Shade listed on its own");
});

// ------------------------------------------------------------------ none held

test("with none of a part held, its set isn't listed, and which one is said", () => {
  assert.equal(why(list(held(0, 1), set)), "Didn't list Prisma Shade Set: You hold no Prisma Shade");
  assert.equal(why(list(held(0, 0), set)), "Didn't list Prisma Shade Set: You hold no Prisma Shade");
  assert.equal(why(list(held(1, 0), set)), "Didn't list Prisma Shade Set: You hold no Prisma Burst Laser");
  assert.equal(heldFor(held(0, 1), set, one), 0);
  assert.equal(spareNow({ model: held(0, 1), index } as never, set, null, null, [])!.kept, "you hold no Prisma Shade");
  // Nothing read: not known, so what is typed goes, as before.
  assert.equal(heldFor(empty, set, one), null);
  assert.equal(list(empty, set).ok, true);
});

// ------------------------------------------------------------------ a used copy, not a sale

test("fewer Shades than sets listed, and a used Burst Laser: the used copy is named, the count stays the Shades'", () => {
  const m = held(1, 3, 0, 1);
  assert.equal(heldFor(m, set, one), 1);
  assert.equal(overListed([up(set, 2)], (o) => heldFor(m, set, o)).shown.length, 1);
  const u = usedOf(m, set)!;
  assert.deepEqual([u.of, u.used], ["Prisma Burst Laser", 1]);
  assert.equal(holdWords(u, 1), "you hold 1 Prisma Shade, and 3 copies of Prisma Burst Laser but 1 was used");
  // Why no second set goes is the Shade: raised on its row, or sent.
  assert.equal(usedWhy(u), "you hold 1 Prisma Shade");
  assert.equal(why(list(m, set, 2)), "Didn't list Prisma Shade Set: You hold 1 Prisma Shade");
  assert.equal(holdWords(usedOf(held(0, 2, 0, 1), set), 0), "you hold no Prisma Shade, and 2 copies of Prisma Burst Laser but 1 was used");
});
