// The two presses on Orders that show hidden listings (marketStore.svelte.ts › showHidden and
// showHiddenUnder), with a listing that offers more copies than can go by now: it is shown with the
// copies that can, in one change, and named with both counts. The count only ever goes down, the price
// stays, and every other refusal keeps the listing hidden. Everything goes through a stand-in market,
// with made-up items; nothing reaches warframe.market.
import "./support/runes";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { market, defaultAdvice, defaultMarketSettings, type MarketSettings } from "../src/lib/backend";
import { shownLines, shownWord, type ShownAgain } from "../src/lib/core/hideUnder";
import type { MarketItem, MyOrder } from "../src/lib/core/market";
import { buildModel, type Model } from "../src/lib/core/model";
import { withNeverSell } from "../src/lib/core/sparesRules";
import type { Bundle, CatalogItem, InventoryRow } from "../src/lib/core/types";

globalThis.fetch = (() => {
  throw new Error("test: no network");
}) as never;
const { mkt } = await import("../src/lib/marketStore.svelte");

const WHOSE = "me|pc";
const ARC = "/Example/Arcane";
const arcane = { id: "arc", slug: "example_arcane", gameRef: ARC, name: "Example Arcane", maxRank: 5, subtypes: null, tags: ["arcane_enhancement", "rare"] } as MarketItem;
const relic = { id: "l1", slug: "lith_l1_relic", gameRef: null, name: "Lith L1 Relic", maxRank: null, subtypes: ["intact", "exceptional", "flawless", "radiant"], tags: ["relic"] } as MarketItem;
const part = { id: "barrel", slug: "example_prime_barrel", gameRef: "/Example/PrimeBarrel", name: "Example Prime Barrel", maxRank: null, subtypes: null, tags: ["prime", "component"] } as MarketItem;

const inv = (item_id: string, name: string, category: string, quantity: number, extra: Partial<InventoryRow> = {}): InventoryRow => ({ item_id, name, category, quantity, mastered: false, image_name: null, rank: null, max_rank: null, ...extra });

/** A maxed Example Arcane, kept, and `loose` unranked ones, all spare; four relics and six barrels. */
function model(loose: number, { age = 60, relicPrice = null as number | null } = {}): Model {
  return buildModel({
    observed_at: Math.floor(Date.now() / 1000) - age,
    inventory: [
      ...(loose ? [inv(ARC, arcane.name, "arcane", loose)] : []),
      inv(`${ARC}#5`, arcane.name, "arcane", 1, { rank: 5, max_rank: 5 }),
      inv("/Example/Prime", "Example Prime", "weapon", 1, { mastered: true }),
      inv("/Example/PrimeBarrel", part.name, "prime_part", 6),
      inv("/Relic/L1Bronze", "Lith L1 Intact", "relic", 4),
    ],
    catalog: [
      { uniqueName: ARC, name: arcane.name, category: "Arcanes", maxRank: 5, tradable: true, rarity: "Rare" },
      { uniqueName: "/Example/Prime", name: "Example Prime", category: "Primary", masterable: true, isPrime: true, components: [{ uniqueName: "/Example/PrimeBarrel", name: "Barrel", ducats: 100, itemCount: 1 }] },
    ] as CatalogItem[],
    relics: [{ uniqueName: "/Relic/L1Bronze", name: "Lith L1 Intact", vaulted: false, rewards: [{ name: "Forma Blueprint", rarity: "Common", chance: 100 }] }],
    prices: { prices: { [arcane.name]: 5, [part.name]: 5, ...(relicPrice ? { [relic.name]: relicPrice } : {}) }, max_rank_prices: { [arcane.name]: 200 }, trade_rate: {} },
  } as unknown as Bundle);
}

const listing = (id: string, quantity: number, extra: Partial<MyOrder> = {}): MyOrder => ({ id, itemId: "arc", type: "sell", platinum: 5, quantity, rank: 0, subtype: null, visible: false, updatedAt: null, ...extra });

/** What warframe.market holds and every change sent to it; `down` refuses changes, `unread` the reads. */
let site: { orders: MyOrder[]; sent: [string, unknown][]; down: boolean; unread: boolean };
let s: MarketSettings;
const real = { ...market };

/** The listings on the site and in the store alike, each hidden by Hide under a price at 50p. */
function hidden(...orders: MyOrder[]) {
  site.orders = orders.map((o) => ({ ...o }));
  mkt.orders = orders.map((o) => ({ ...o }));
  s.hideUnder.hidden = orders.map((o) => ({ id: o.id, whose: WHOSE, platinum: o.platinum, quantity: o.quantity, under: 50, at: Date.now() }));
}

beforeEach(() => {
  Object.assign(market, real);
  site = { orders: [], sent: [], down: false, unread: false };
  market.myOrders = async () => {
    if (site.unread) throw new Error("503 Service Unavailable");
    return site.orders.map((o) => ({ ...o }));
  };
  market.update = (async (id: string, c: Partial<MyOrder>) => {
    site.sent.push([id, c]);
    if (site.down) throw new Error("503 Service Unavailable");
    site.orders = site.orders.map((o) => (o.id === id ? { ...o, ...c } : o));
  }) as never;
  mkt.account = { linked: true, backing: "keyring", profile: { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true }, error: null } as never;
  mkt.items = [arcane, relic, part];
  mkt.model = model(29);
  mkt.advice = defaultAdvice();
  s = { ...defaultMarketSettings(), approved: {}, minPrice: 1, minByCategory: {} };
  mkt.rules = s;
  mkt.orders = [];
  mkt.log = [];
  mkt.op = null;
  mkt.pass = null;
  mkt.selling.clear();
  (mkt as unknown as { underLeft: unknown[] }).underLeft = [];
});

/** Each press, and what it says: how many shown, which with fewer copies, which stayed hidden and why. */
const presses: [string, () => Promise<ShownAgain>][] = [
  ["Show the listings hidden under a price", async () => {
    const r = await mkt.showHiddenUnder();
    assert.ok(r);
    return r;
  }],
  ["Make hidden listings visible", async () => {
    const r: ShownAgain = { shown: [], lowered: [], stayed: [] };
    const n = await mkt.showHidden(mkt.orders.filter((o) => !o.visible), undefined, false, r);
    assert.equal(n, r.shown.length);
    return r;
  }],
];
const on = (id: string) => {
  const o = site.orders.find((x) => x.id === id)!;
  return [o.visible, o.quantity, o.platinum];
};
const counts = (r: ShownAgain) => r.lowered.map((l) => [l.o.id, l.from, l.o.quantity]);

for (const [name, press] of presses) {
  test(`${name}: 40 copies listed and 29 left to go, one press shows it with 29 and says it was 40`, async () => {
    hidden(listing("a", 40));
    const r = await press();
    assert.deepEqual(site.sent, [["a", { visible: true, quantity: 29 }]], "the count and the shown state in one change, no price");
    assert.deepEqual(on("a"), [true, 29, 5]);
    assert.deepEqual(r.shown.map((o) => o.id), ["a"]);
    assert.deepEqual(counts(r), [["a", 40, 29]]);
    assert.deepEqual(r.stayed, []);
    assert.ok(mkt.log.some((l) => l.text === "Example Arcane R0: shown with 29 copies, not the 40 it had: no more can go now"), mkt.log.map((l) => l.text).join("\n"));
    assert.ok(!mkt.log.some((l) => l.text.startsWith("Didn't list")), "not told as refused");
    assert.deepEqual(s.hideUnder.hidden, []);
  });

  test(`${name}: a listing whose copies can all go keeps its number, and no count is sent`, async () => {
    hidden(listing("a", 12));
    const r = await press();
    assert.deepEqual(site.sent, [["a", { visible: true }]]);
    assert.deepEqual(counts(r), []);
  });

  test(`${name}: with none spare it stays hidden, and the line says why once`, async () => {
    mkt.model = model(0);
    hidden(listing("a", 40));
    const r = await press();
    assert.deepEqual(site.sent, []);
    assert.deepEqual(on("a"), [false, 40, 5]);
    assert.equal(r.stayed.length, 1);
    assert.match(r.stayed[0].why, /^The copies your maxed one needs are kept \(0 held, 0 spare\)$/);
    assert.deepEqual(s.hideUnder.hidden.map((h) => h.id), ["a"]);
  });

  test(`${name}: two listings of the same copies never offer more together than can go`, async () => {
    hidden(listing("a", 20), listing("b", 20, { platinum: 6 }));
    await press();
    const shown = site.orders.filter((o) => o.visible);
    assert.deepEqual(shown.map((o) => [o.id, o.quantity]), [["a", 9], ["b", 20]]);
    assert.equal(shown.reduce((n, o) => n + o.quantity, 0), 29);
  });

  test(`${name}: copies already offered by a shown listing are taken off`, async () => {
    hidden(listing("a", 20));
    const up = listing("up", 25, { platinum: 7, visible: true });
    site.orders.push(up);
    mkt.orders = [...mkt.orders, { ...up }];
    await press();
    assert.deepEqual(on("a"), [true, 4, 5]);
    assert.deepEqual(on("up"), [true, 25, 7]);
  });

  test(`${name}: a failed request leaves it hidden with its old number, and the next press tries again`, async () => {
    hidden(listing("a", 40));
    site.down = true;
    const r = await press();
    assert.deepEqual(r.stayed.map((x) => [x.o.id, x.why]), [["a", "warframe.market didn't take it (503 Service Unavailable)"]]);
    assert.deepEqual(counts(r), []);
    assert.deepEqual(mkt.orders.map((o) => [o.visible, o.quantity]), [[false, 40]]);
    assert.deepEqual(s.hideUnder.hidden.map((h) => [h.id, h.quantity]), [["a", 40]]);
    site.down = false;
    await press();
    assert.deepEqual(on("a"), [true, 29, 5]);
  });

  test(`${name}: an answer lost for a listing whose copies can all go is told by the read after it too`, async () => {
    hidden(listing("a", 5), listing("b", 6, { platinum: 6 }));
    const send = market.update;
    market.update = (async (...a: Parameters<typeof send>) => {
      if (a[0] === "a") await send(...a);
      throw new Error("warframe.market couldn't be reached: operation timed out");
    }) as never;
    const r = await press();
    assert.deepEqual([r.shown.map((o) => o.id), counts(r), r.stayed.map((x) => x.o.id), r.unsure], [["a"], [], ["b"], undefined]);
    assert.deepEqual(s.hideUnder.hidden.map((h) => h.id), ["b"]);
  });

  test(`${name}: with the listings unread just before, no count is sent, and the next press tries again`, async () => {
    hidden(listing("a", 40));
    site.unread = true;
    const r = await press();
    assert.deepEqual(site.sent, []);
    assert.match(r.stayed[0]?.why ?? "", /^Only 29 can go \(29 held, 29 spare\).*your listings couldn't be read/);
    assert.deepEqual(shownWord(r), { word: "1 not shown", bad: true }, "a read that failed isn't told as a rule's doing");
    site.unread = false;
    await press();
    assert.deepEqual(on("a"), [true, 29, 5]);
  });

  test(`${name}: with the listings unread just before, one its lower number wouldn't show is told the reason that holds it back`, async () => {
    // Six barrels can go, but at 5p their ducats are worth more: reading the listings wouldn't help.
    hidden(listing("p", 9, { itemId: "barrel", rank: null }));
    site.unread = true;
    const r = await press();
    assert.deepEqual(site.sent, []);
    assert.match(r.stayed[0]?.why ?? "", /^At 5p it's worth less than its ducats/);
    assert.doesNotMatch(r.stayed[0].why, /can be shown/);
  });

  /** The press, with 5 saved on the row while the press's first read of the listings is on its way. `arrives`, `answers`: waited for before warframe.market has the save, and before it answers it. */
  async function savedMeanwhile({ arrives, answers }: { arrives?: Promise<void>; answers?: Promise<void> }) {
    hidden(listing("a", 40));
    const [read, send] = [market.myOrders, market.update];
    let reads = 0;
    let saved: Promise<boolean> | undefined;
    market.update = (async (...a: Parameters<typeof send>) => {
      const save = !("visible" in a[1]);
      if (save) await arrives;
      await send(...a);
      if (save) await answers;
    }) as never;
    market.myOrders = async () => {
      const before = await read();
      if (++reads === 1) {
        saved = mkt.update(mkt.orders[0], { quantity: 5 });
        await new Promise((r) => setTimeout(r, 5));
      }
      return before;
    };
    return { r: await press(), saved: saved! };
  }

  test(`${name}: a lower number saved on its row while the listings are read is never raised`, async () => {
    const { saved } = await savedMeanwhile({ answers: new Promise((r) => setTimeout(r, 40)) });
    assert.equal(await saved, true);
    assert.deepEqual(site.sent[0], ["a", { quantity: 5 }]);
    assert.ok(!site.sent.slice(1).some(([, c]) => "quantity" in (c as object)), JSON.stringify(site.sent));
    assert.equal(on("a")[1], 5);
  });

  test(`${name}: nor while that save is still on its way: nothing is sent over it, and the line says so`, async () => {
    let go = () => {};
    const out = new Promise<void>((r) => (go = r));
    const { r, saved } = await savedMeanwhile({ arrives: out });
    const before = [...site.sent];
    go();
    assert.equal(await saved, true);
    assert.deepEqual(before, []);
    assert.match(r.stayed[0]?.why ?? "", /^Only 29 can go .*An earlier change of it isn't settled yet, so no lower number was sent: try again in a minute$/);
    assert.deepEqual(on("a"), [false, 5, 5]);
  });

  test(`${name}: a listing with a Sold not through yet isn't lowered under it, and the line says so`, async () => {
    hidden(listing("a", 40));
    mkt.selling.add("a");
    const r = await press();
    assert.deepEqual(site.sent, []);
    assert.match(r.stayed[0]?.why ?? "", /^Only 29 can go .*It can be shown with those once the Sold on it is through or undone$/);
    mkt.selling.delete("a");
    await press();
    assert.deepEqual(on("a"), [true, 29, 5]);
  });

  test(`${name}: a Sold not through yet on a listing whose copies can all go doesn't hold it back`, async () => {
    hidden(listing("a", 12));
    mkt.selling.add("a");
    await press();
    assert.deepEqual(site.sent, [["a", { visible: true }]]);
  });

  test(`${name}: a listing gone by the read just before is told as gone, not as still hidden`, async () => {
    hidden(listing("a", 40));
    site.orders = [];
    const r = await press();
    assert.deepEqual(site.sent, []);
    assert.deepEqual(r.stayed, []);
    const said = shownLines(r, () => "Example Arcane R0").map((l) => l.text).join("\n") + ((r as { left?: { why: string }[] }).left ?? []).map((l) => `\n${l.why}`).join("");
    assert.match(said, /^0 listings shown again\.\n(Example Arcane R0: it's no longer listed \(already sold or removed\)\.|sold out or removed)$/);
  });

  test(`${name}: every other refusal stays, with fewer copies too`, async () => {
    const refused = async (why: RegExp, o = listing("a", 40)) => {
      hidden(o);
      const r = await press();
      assert.deepEqual(site.sent, [], String(why));
      assert.match(r.stayed[0]?.why ?? "", why);
      assert.doesNotMatch(r.stayed[0].why, /Didn't list/);
    };
    s.minByCategory = { arcanes: 8 };
    await refused(/^5p is under your 8p minimum/);
    s.minByCategory = {};
    mkt.model = model(29, { age: 5 * 3600 });
    await refused(/^MyOrbiter can't prove it's spare: your inventory was last read 5 hours ago/);
    mkt.model = model(29);
    // Six barrels held, and at 5p its ducats are worth more: fewer copies don't change that.
    await refused(/^At 5p it's worth less than its ducats/, listing("p", 9, { itemId: "barrel", rank: null }));
    // No sales to price the relic by: every copy is kept.
    await refused(/^4 kept: /, listing("r", 6, { itemId: "l1", rank: null, subtype: "intact" }));
    s.spares = withNeverSell(s.spares, { id: "arc", name: arcane.name, cat: "arcanes" });
    await refused(/^It's on your never-sell list/);
  });
}

test("a listing lowered on the website since the last read is never raised by either press", async () => {
  hidden(listing("a", 40));
  site.orders = [listing("a", 10)];
  const r = await presses[1][1]();
  assert.deepEqual(site.sent, [["a", { visible: true }]], "shown as it is now, no count sent");
  assert.deepEqual(on("a"), [true, 10, 5]);
  assert.deepEqual(counts(r), []);

  site.sent = [];
  hidden(listing("a", 40));
  site.orders = [listing("a", 10)];
  const u = await mkt.showHiddenUnder();
  assert.deepEqual(site.sent, [], "changed since the hide: left as it is");
  assert.deepEqual(u?.left.map((l) => l.why), ["price or copies changed since"]);
});

test("the last-copy rule, which shows by itself, still refuses such a listing and lowers nothing", async () => {
  hidden(listing("a", 40));
  s.hideUnder.hidden = [];
  const missed: string[] = [];
  assert.deepEqual(await mkt.setShown(mkt.orders, true, true, undefined, (_, why) => missed.push(why), "last-copy"), []);
  assert.deepEqual(site.sent, []);
  assert.match(missed[0], /^Only 29 can go/);
});

for (const [name, press] of presses) {
  test(`${name}: its answer lost and a copy sold on the website meanwhile, the fewer copies aren't told as all that can go`, async () => {
    hidden(listing("a", 5));
    market.update = (async (id: string, c: Partial<MyOrder>) => {
      site.sent.push([id, c]);
      site.orders = [{ ...site.orders[0], ...c, quantity: 4 }];
      throw new Error("warframe.market couldn't be reached: operation timed out");
    }) as never;
    const r = await press();
    assert.deepEqual(site.sent, [["a", { visible: true }]]);
    assert.deepEqual(shownLines(r, () => "Example Arcane R0").map((l) => l.text), ["1 listing shown again.", "Example Arcane R0: shown with 4 copies, it was 5."]);
    assert.ok(!mkt.log.some((l) => /no more can go now/.test(l.text)));
  });

  test(`${name}: the platform changed part way is told as a failure`, async () => {
    hidden(listing("a", 2), listing("b", 3));
    const send = market.update;
    market.update = (async (...a: Parameters<typeof send>) => {
      await send(...a);
      (mkt as unknown as { platformTurn: number }).platformTurn++;
    }) as never;
    const r = await press();
    assert.deepEqual(r.stayed.map((x) => x.why), ["the platform changed before its turn"]);
    assert.deepEqual(shownWord(r), { word: "1 not shown", bad: true });
  });
}

test("the lines under the button: one for each listing shown with fewer copies or still hidden, and why the numbers fell", () => {
  const name = (o: MyOrder) => `Example ${o.id}`;
  const text = (r: ShownAgain) => shownLines(r, name).map((l) => l.text);
  const [x, y, z] = [listing("x", 1), listing("y", 29), listing("z", 1)];
  const low = (o: MyOrder, from: number) => ({ o, from });
  assert.deepEqual(text({ shown: [x, y, z], lowered: [low(y, 40), low(z, 2)], stayed: [{ o: listing("w", 3), why: "Every copy is kept" }] }), [
    "3 listings shown again, 2 with fewer copies: no more can go now.",
    "Example y: shown with 29 copies, it was 40.",
    "Example z: shown with 1 copy, it was 2.",
    "Example w stays hidden: Every copy is kept.",
  ]);
  assert.equal(text({ shown: [y, z], lowered: [low(y, 40), low(z, 2)], stayed: [] })[0], "2 listings shown again, 2 with fewer copies: no more can go now.");
  assert.equal(text({ shown: [x, y], lowered: [low(y, 40)], stayed: [] })[0], "2 listings shown again, 1 with fewer copies: no more can go now.");
  assert.equal(text({ shown: [y], lowered: [low(y, 40)], stayed: [] })[0], "1 listing shown again, with fewer copies: no more can go now.");
  assert.deepEqual(text({ shown: [x], lowered: [], stayed: [] }), ["1 listing shown again."]);
  assert.deepEqual(text({ shown: [], lowered: [], stayed: [], gone: [listing("g", 2)] }), ["0 listings shown again.", "Example g: it's no longer listed (already sold or removed)."]);
});

test("a listing shown with fewer copies, or kept hidden by a rule, isn't told as a failure; one warframe.market refused, or not known, is", () => {
  const [a, b] = [listing("a", 29), listing("b", 5)];
  const bad = (r: ShownAgain) => shownLines(r, (o) => o.id).filter((l) => l.bad).map((l) => l.text);
  const kept: ShownAgain = { shown: [a], lowered: [{ o: a, from: 40 }], stayed: [{ o: b, why: "Every copy is kept (5 held, 0 spare)" }] };
  assert.deepEqual(bad(kept), []);
  assert.deepEqual(shownWord(kept), { word: "1 shown, 1 kept hidden", bad: false });
  assert.deepEqual(shownWord({ ...kept, shown: [], lowered: [] }), { word: "1 kept hidden", bad: false });
  assert.deepEqual(shownWord({ shown: [a], lowered: [], stayed: [] }), { word: "1 shown", bad: false });
  assert.deepEqual(shownWord({ shown: [], lowered: [], stayed: [], gone: [a] }), { word: "None to show", bad: false });
  const refused: ShownAgain = { ...kept, stayed: [...kept.stayed, { o: listing("c", 2), why: "warframe.market didn't take it (503)", failed: true }] };
  assert.deepEqual(bad(refused), ["c stays hidden: warframe.market didn't take it (503)."]);
  assert.deepEqual(shownWord(refused), { word: "1 not shown", bad: true });
  const unsure: ShownAgain = { shown: [], lowered: [], stayed: [], unsure: [{ o: a, why: "no clear answer" }] };
  assert.deepEqual(bad(unsure), ["a may or may not be shown now: no clear answer."]);
  assert.deepEqual(shownWord(unsure), { word: "1 not known", bad: true });
});
