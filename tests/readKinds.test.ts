// A read of the inventory that misses a whole kind of item (core/readKinds.ts): its listings stay as
// they are until a later read agrees. The demo account stands in for a player: a kind is taken out of
// its inventory, as a section TennoScope stops understanding would be.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel, type Model } from "../src/lib/core/model";
import { bulkPlan, sellTargets, unplacedListing, type BulkAction, type BulkContext } from "../src/lib/core/bulk";
import { heldFor, indexItems, overListed, type BookOrder, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { guardListing, spareNow } from "../src/lib/core/listGuard";
import { MANY, doubtedKinds, emptyReadCounts, kindCounts, readDoubt, takeCounts, takeRead, type ReadCounts } from "../src/lib/core/readKinds";
import { readCountsOf } from "../src/lib/core/savedGame";
import { allOn, defaultSparesRules } from "../src/lib/core/sparesRules";
import { defaultAdvice } from "../src/lib/backend";
import type { Bundle, InventoryRow } from "../src/lib/core/types";

const demo = JSON.parse(readFileSync(new URL("../demo/dev-bundle.json", import.meta.url), "utf8")) as Bundle;
const items = JSON.parse(readFileSync(new URL("../demo/dev-market-items.json", import.meta.url), "utf8")) as MarketItem[];
const index = indexItems(items);
const T0 = demo.observed_at!;

/** The model as App.svelte makes it: built from the read, with the kinds the record doubts. */
function read(log: ReadCounts, inventory: InventoryRow[], at: number, imprints: { type: string }[] | null = null): { m: Model; log: ReadCounts } {
  const m = buildModel({ ...demo, observed_at: at, inventory }, undefined, null, null, imprints as never);
  const next = takeRead(log, m);
  return { m: { ...m, doubted: doubtedKinds(next) }, log: next };
}
const full = read(emptyReadCounts(), demo.inventory, T0);

const path = (r: InventoryRow) => r.item_id.split("#")[0];
/** The sections of the game's answer, by what each holds. */
const SECTIONS: Record<string, (r: InventoryRow) => boolean> = {
  misc: (r) => ["relic", "resource"].includes(r.category) && !path(r).includes("/FusionTreasures/") || (["prime_part", "blueprint"].includes(r.category) && !/Blueprint$/.test(path(r))),
  recipes: (r) => ["prime_part", "blueprint"].includes(r.category) && /Blueprint$/.test(path(r)),
  unranked: (r) => ["mod", "arcane"].includes(r.category) && !r.rank,
  ranked: (r) => ["mod", "arcane"].includes(r.category) && !!r.rank,
  relics: (r) => r.category === "relic",
  weapons: (r) => r.category === "weapon",
  frames: (r) => r.category === "frame",
};
const without = (s: string) => demo.inventory.filter((r) => !SECTIONS[s](r));

/** A listing of every market item the demo holds, at each rank and variant held, one copy fewer than held or one. */
const listings: MyOrder[] = [];
for (const it of items) {
  for (const rank of it.maxRank != null ? [0, it.maxRank] : [null]) for (const subtype of it.subtypes ?? [null]) {
    const n = heldFor(full.m, it, { rank, subtype });
    if (n) listings.push({ id: `o${listings.length}`, itemId: it.id, type: "sell", platinum: 50, quantity: n, rank, subtype, visible: true, updatedAt: null });
  }
}
const book: BookOrder[] = [0, 1, 2].map((i) => ({ id: `b${i}`, type: "sell", platinum: 50, quantity: 1, rank: 0, subtype: null, visible: true, user: { id: `u${i}`, ingameName: `Tenno_${i}`, status: "ingame", platform: "pc", crossplay: true } }) as never);
const rules = allOn(defaultSparesRules());
const advice = { ...defaultAdvice(), platPerDucat: 0 };
function plan(m: Model, orders = listings): BulkAction[] {
  const c = { model: m, index, orders, me: { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true }, books: Object.fromEntries(items.map((i) => [i.slug, book])), minPrice: 1, minShare: 0, floors: {}, paused: {}, limit: Infinity, advice, now: T0 * 1000 } as unknown as BulkContext;
  return bulkPlan(c, rules, sellTargets(m, rules, advice, index));
}
const orderOf = (a: BulkAction) => (a.type === "update" || a.type === "remove" ? a.order.id : null);
/** Each listing the plan takes down or lowers: the copies it leaves. */
const cuts = (actions: BulkAction[]) => new Map(actions.flatMap((a) => (a.type === "remove" ? [[a.order.id, 0] as const] : a.type === "update" && a.quantity < a.order.quantity ? [[a.order.id, a.quantity] as const] : [])));
/** What the plan of the full read cuts by the keep rules anyway. */
const usual = cuts(plan(full.m));

test("the demo holds many of each kind taken out here", () => {
  for (const s of Object.keys(SECTIONS)) assert.ok(demo.inventory.filter((r) => SECTIONS[s](r) && r.quantity > 0).length >= MANY, s);
  assert.ok(listings.length > 40);
});

for (const s of Object.keys(SECTIONS)) {
  test(`a read without the ${s}: nothing is taken down or lowered that the read before left up`, () => {
    const second = read(full.log, without(s), T0 + 600);
    assert.ok(second.m.doubted?.size, "the kind is doubted");
    const actions = plan(second.m);
    const now = cuts(actions);
    for (const [id, left] of now) {
      const before = usual.get(id);
      assert.ok(before != null && left >= before, `${index.byId.get(listings.find((o) => o.id === id)!.itemId)!.name}: left ${left}, ${before ?? "all"} by the read before`);
    }
    const lines = actions.filter((a) => a.type === "skip" && a.rule === "plan.incomplete");
    assert.ok(lines.length, "said in the plan");
    for (const a of lines) assert.match((a as { why: string }).why, /^The last inventory read looks incomplete \(.+ you had are missing from it\)/);
    // Nothing new goes up of what can't be counted.
    for (const a of actions) if (a.type === "create") assert.equal(readDoubt(second.m, a.item), null, a.item.name);
  });

  test(`a later read without the ${s} is believed, the same read seen again isn't`, () => {
    const second = read(full.log, without(s), T0 + 600);
    const again = read(second.log, without(s), T0 + 600);
    assert.deepEqual(again.m.doubted, second.m.doubted);
    assert.equal(again.log, second.log, "nothing to save again");
    // Through the settings file, as a restart reads it back.
    const restarted = read(readCountsOf(JSON.parse(JSON.stringify(second.log))), without(s), T0 + 600);
    assert.deepEqual(restarted.m.doubted, second.m.doubted);
    const third = read(second.log, without(s), T0 + 1200);
    assert.equal(third.m.doubted, null);
    const plain = cuts(plan(buildModel({ ...demo, inventory: without(s) })));
    assert.deepEqual(cuts(plan(third.m)), plain, "the plan is as ever");
  });
}

test("a kind that comes back is counted as ever", () => {
  const second = read(full.log, without("relics"), T0 + 600);
  const third = read(second.log, demo.inventory, T0 + 1200);
  assert.equal(third.m.doubted, null);
  assert.deepEqual(third.log.counts, full.log.counts);
  const fourth = read(third.log, without("relics"), T0 + 1800);
  assert.ok(fourth.m.doubted?.has("relic"), "and doubted again when it goes again");
});

test("relics gone from a read: relic listings stay, the mods' ones go on as ever", () => {
  const second = read(full.log, [...without("relics")], T0 + 600);
  const actions = plan(second.m);
  const isRelic = (id: string) => !!index.byId.get(id)!.tags?.includes("relic");
  const relics = listings.filter((o) => isRelic(o.itemId));
  assert.ok(relics.length);
  const told = new Set(actions.flatMap((a) => (a.type === "skip" && a.rule === "plan.incomplete" ? [a.itemId] : [])));
  for (const o of relics) assert.ok(told.has(o.itemId));
  assert.ok(![...told].some((id) => !isRelic(id!)), "only relics are left alone");
  // The listing is neither over what's held (Home, Orders' Sold?) nor counted as none.
  assert.equal(heldFor(second.m, index.byId.get(relics[0].itemId)!, relics[0]), null);
  assert.deepEqual(overListed(relics, (o) => heldFor(second.m, index.byId.get(o.itemId)!, o)), { shown: [], hidden: [] });
});

test("a doubted listing isn't taken down to make room for a new one", () => {
  const second = read(full.log, without("relics"), T0 + 600);
  const cheap = listings.filter((o) => index.byId.get(o.itemId)!.tags?.includes("relic")).map((o) => ({ ...o, platinum: 1, quantity: 1 }));
  const c = { model: second.m, index, orders: cheap, me: { id: "me" }, books: Object.fromEntries(items.map((i) => [i.slug, book])), minPrice: 1, minShare: 0, floors: {}, paused: {}, limit: cheap.length, advice, now: T0 * 1000 } as unknown as BulkContext;
  assert.deepEqual(bulkPlan(c, rules, sellTargets(second.m, rules, advice, index)).filter((a) => a.type === "remove"), []);
});

test("the last check: nothing of a doubted kind goes up by itself, and by hand no more than the read shows", () => {
  const second = read(full.log, without("relics"), T0 + 600);
  const o = listings.find((x) => index.byId.get(x.itemId)!.tags?.includes("relic"))!;
  const item = index.byId.get(o.itemId)!;
  const c = { model: second.m, index, now: (T0 + 700) * 1000, fullMode: true, rules: defaultSparesRules() };
  const ask = { item, rank: null, subtype: o.subtype, quantity: 1, platinum: 50 };
  const auto = guardListing(c, ask);
  assert.ok(!auto.ok);
  assert.match(auto.why, /can't prove it's spare: the last inventory read looks incomplete \(relics/);
  const hand = guardListing(c, { ...ask, manual: true });
  assert.ok(!hand.ok);
  assert.match(hand.why, /looks incomplete/);
  // The form's figure is the read's own, as before: never more for not knowing.
  const plain = { ...c, model: { ...second.m, doubted: null } };
  assert.deepEqual(spareNow(c, item, null, o.subtype, []), spareNow(plain, item, null, o.subtype, []));
  assert.equal(guardListing(plain, { ...ask, manual: true }).ok, false);
});

test("an unplaced Prime part listed isn't lowered by the timer while its kind is doubted", () => {
  const it: MarketItem = { id: "x", slug: "example_prime_blueprint", gameRef: "/Lotus/Types/Recipes/Weapons/ExamplePrimeBlueprint", name: "Example Prime Blueprint", maxRank: null, subtypes: null, tags: ["blueprint", "prime"] };
  const held: InventoryRow = { item_id: it.gameRef!, name: it.name, category: "prime_part", quantity: 1, mastered: false, image_name: null, rank: null, max_rank: null };
  const first = read(emptyReadCounts(), [...demo.inventory, held], T0);
  assert.equal(unplacedListing({ model: first.m, index }, it), true);
  const second = read(first.log, without("recipes"), T0 + 600);
  assert.equal(unplacedListing({ model: second.m, index }, it), true);
  assert.equal(unplacedListing({ model: read(second.log, without("recipes"), T0 + 1200).m, index }, it), false, "believed gone");
});

// ---------------------------------------------------------------- the counts alone

const log = (relic: number, at = 1000): ReadCounts => ({ at, counts: { relic } });
const gone = (l: ReadCounts) => Object.keys(l.missing ?? {});

test("few held before is a sale, many is doubted; a few left of many still is", () => {
  assert.deepEqual(gone(takeCounts(log(MANY - 1), { relic: 0 }, 2000)), []);
  assert.deepEqual(gone(takeCounts(log(MANY), { relic: 0 }, 2000)), ["relic"]);
  assert.deepEqual(gone(takeCounts(log(MANY), { relic: 1 }, 2000)), []);
  assert.deepEqual(gone(takeCounts(log(400), { relic: 39 }, 2000)), ["relic"]);
  assert.deepEqual(gone(takeCounts(log(400), { relic: 40 }, 2000)), []);
});

test("a first read is only remembered", () => {
  assert.deepEqual(takeCounts(emptyReadCounts(), { relic: 0 }, 1000), { at: 1000, counts: { relic: 0 } });
});

test("an older read (the clock set back) confirms nothing: a later one than it does", () => {
  const missed = takeCounts(log(40), { relic: 0 }, 2000);
  const back = takeCounts(missed, { relic: 0 }, 500);
  assert.deepEqual(back.missing, { relic: { had: 40, at: 500, reads: 1 } });
  assert.deepEqual(takeCounts(back, { relic: 0 }, 600), { at: 600, counts: { relic: 0 } });
});

test("imprints come with a report of their own: one read more, and one that lands late is seen", () => {
  let l: ReadCounts = { at: 1000, counts: { imprint: 9 } };
  l = takeCounts(l, { imprint: 9 }, 2000);
  l = takeCounts(l, { imprint: 0 }, 2000);
  assert.deepEqual(gone(l), ["imprint"], "the report after its read");
  l = takeCounts(l, { imprint: 0 }, 3000);
  assert.deepEqual(gone(l), ["imprint"], "the next read may still carry the same report");
  assert.deepEqual(gone(takeCounts(l, { imprint: 9 }, 3000)), [], "back with its own report");
  l = takeCounts(l, { imprint: 0 }, 4000);
  assert.deepEqual(gone(l), []);
  assert.deepEqual(gone(takeCounts({ at: 1000, counts: { imprint: 9 } }, {}, 2000)), [], "not passed: not none");
});

test("the record holds counts and nothing else, and an odd one starts again", () => {
  assert.ok(Object.values(kindCounts(full.m)).every(Number.isInteger));
  assert.deepEqual(readCountsOf({ at: "x", counts: { relic: 4 } }), emptyReadCounts());
  assert.deepEqual(readCountsOf({ at: 5, counts: { relic: 4, part: -1, other: 3 }, missing: { ranked: { had: 9, at: 5, reads: 1 }, weapon: 4 } }), { at: 5, counts: { relic: 4 }, missing: { ranked: { had: 9, at: 5, reads: 1 } } });
});
