// A read of the inventory that has lost most or all of a kind of item (core/readKinds.ts): its listings stay as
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
import { modRows } from "../src/lib/core/views";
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
const slotOf = (r: InventoryRow) => full.m.catalogByUnique.get(path(r))?.category;
/** The sections of the game's answer, by what each holds, and the kinds counted apart in them. */
const SECTIONS: Record<string, (r: InventoryRow) => boolean> = {
  misc: (r) => ["relic", "resource"].includes(r.category) && !path(r).includes("/FusionTreasures/") || (["prime_part", "blueprint"].includes(r.category) && !/Blueprint$/.test(path(r))),
  recipes: (r) => ["prime_part", "blueprint"].includes(r.category) && /Blueprint$/.test(path(r)),
  unranked: (r) => ["mod", "arcane"].includes(r.category) && !r.rank,
  ranked: (r) => ["mod", "arcane"].includes(r.category) && !!r.rank,
  relics: (r) => r.category === "relic",
  weapons: (r) => r.category === "weapon",
  "melee weapons": (r) => r.category === "weapon" && slotOf(r) === "Melee",
  "primary weapons": (r) => r.category === "weapon" && slotOf(r) === "Primary",
  "secondary weapons": (r) => r.category === "weapon" && slotOf(r) === "Secondary",
  "unranked mods": (r) => r.category === "mod" && !r.rank,
  "unranked arcanes": (r) => r.category === "arcane" && !r.rank,
  "ranked arcanes": (r) => r.category === "arcane" && !!r.rank,
  "Prime parts": (r) => r.category === "prime_part" && !/Blueprint$/.test(path(r)),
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

test("one weapon section gone is told by its own name", () => {
  for (const [s, k] of [["melee weapons", "melee"], ["primary weapons", "primary"], ["secondary weapons", "secondary"]] as const) {
    const second = read(full.log, without(s), T0 + 600);
    assert.deepEqual([...second.m.doubted!], [k]);
    assert.match(readDoubt(second.m, { name: "Example Prime Blade", tags: ["prime", "component"] })!, new RegExp(`\\(${s} you had`));
  }
});

test("arcanes gone: their listings stay, the mods' ones go on as ever, and the other way round", () => {
  const isArcane = (id: string) => !!index.byId.get(id)!.tags?.includes("arcane_enhancement");
  const told = (s: string) => plan(read(full.log, without(s), T0 + 600).m).flatMap((a) => (a.type === "skip" && a.rule === "plan.incomplete" ? [a.itemId!] : []));
  const arcanes = told("unranked arcanes"), mods = told("unranked mods");
  assert.ok(arcanes.length && arcanes.every(isArcane));
  assert.ok(mods.length && !mods.some(isArcane));
});

test("unranked mods lost but for the 15% that come in another section: nothing is taken down for it", () => {
  const isIt = SECTIONS["unranked mods"];
  let left = Math.floor(demo.inventory.filter(isIt).reduce((n, r) => n + r.quantity, 0) * 0.15);
  const some = demo.inventory.filter((r) => !isIt(r) || (left -= r.quantity) >= 0);
  const second = read(full.log, some, T0 + 600);
  assert.ok(second.m.doubted?.has("mod"));
  for (const [id, n] of cuts(plan(second.m))) assert.ok(n >= (usual.get(id) ?? Infinity), index.byId.get(listings.find((o) => o.id === id)!.itemId)!.name);
});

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

// Which copies of a mod are installed comes with the gear they sit in: a read without that gear
// counts them as loose. Three maxed Adaptations here, each in the build of another primary weapon.
const ADAPTATION = items.find((i) => i.name === "Adaptation")!;
const adaptation = (equipped?: number): InventoryRow => ({ item_id: `${ADAPTATION.gameRef}#10`, name: "Adaptation", category: "mod", quantity: 3, mastered: false, image_name: null, rank: 10, max_rank: 10, ...(equipped == null ? {} : { equipped }) });
const withAdaptation = (rows: InventoryRow[], equipped?: number) => [...rows.filter((r) => path(r) !== ADAPTATION.gameRef), adaptation(equipped)];
const spareOf = (m: Model) => modRows(m).find((r) => r.name === "Adaptation")!.extras;
const linesOf = (m: Model, orders: MyOrder[] = []) => plan(m, orders).filter((a) => (a.type === "skip" ? a.itemId : a.item.id) === ADAPTATION.id);
/** The last check, asked to list one maxed Adaptation. */
const askOne = (m: Model, at: number, manual = false) => guardListing({ model: m, index, now: (at + 60) * 1000, fullMode: true, rules: defaultSparesRules() }, { item: ADAPTATION, rank: 10, subtype: null, quantity: 1, platinum: 50, manual });

test("a read without the primary weapons: a mod installed in them isn't put up, and its listing stays as it is", () => {
  const first = read(emptyReadCounts(), withAdaptation(demo.inventory, 3), T0);
  assert.equal(spareOf(first.m), 0, "every copy is installed");
  assert.deepEqual(linesOf(first.m), []);
  // The read says none is installed, or, with no build left in it that holds a mod, doesn't say.
  for (const equipped of [0, undefined]) {
    const lost = withAdaptation(without("primary weapons"), equipped);
    const second = read(first.log, lost, T0 + 600);
    assert.deepEqual([...second.m.doubted!], ["primary"]);
    assert.equal(spareOf(second.m), 1, "counted as loose, one looks spare");
    const actions = linesOf(second.m);
    assert.deepEqual(actions.map((a) => [a.type, a.rule]), [["skip", "plan.incomplete"]]);
    assert.match((actions[0] as { why: string }).why, /^The last inventory read looks incomplete \(primary weapons you had are missing from it\): not listed/);
    const auto = askOne(second.m, T0 + 600);
    assert.ok(!auto.ok);
    assert.match(auto.why, /can't prove it's spare: the last inventory read looks incomplete \(primary weapons/);
    const mine: MyOrder = { id: "mine", itemId: ADAPTATION.id, type: "sell", platinum: 40, quantity: 2, rank: 10, subtype: null, visible: true, updatedAt: null };
    assert.deepEqual(linesOf(second.m, [mine]).map((a) => [a.type, a.rule]), [["skip", "plan.incomplete"]], "a listing of it is left as it is");
    // The weapons back in the next read: counted as ever.
    const third = read(second.log, withAdaptation(demo.inventory, 3), T0 + 1200);
    assert.equal(third.m.doubted, null);
    assert.deepEqual(linesOf(third.m), []);
  }
});

test("mods wait for every kind of gear that can hold them; arcanes and the kinds that hold none change nothing", () => {
  const m = read(emptyReadCounts(), withAdaptation(demo.inventory, 0), T0).m;
  assert.deepEqual(linesOf(m).map((a) => a.type), ["create"], "a whole read lists the spare one");
  assert.equal(askOne(m, T0).ok, true);
  for (const k of ["frame", "melee", "primary", "secondary", "weapon", "companion"] as const) {
    const doubted: Model = { ...m, doubted: new Set([k]) };
    assert.deepEqual(linesOf(doubted).map((a) => [a.type, a.rule]), [["skip", "plan.incomplete"]], k);
    assert.equal(askOne(doubted, T0).ok, false, k);
    assert.equal(readDoubt(doubted, { name: "Arcane Example", tags: ["arcane_enhancement"] }), null, k);
  }
  for (const k of ["relic", "primePart", "blueprint", "arcane", "resource", "imprint"] as const) assert.deepEqual(linesOf({ ...m, doubted: new Set([k]) }).map((a) => a.type), ["create"], k);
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
  assert.deepEqual(gone(takeCounts(log(MANY), { relic: 1 }, 2000)), ["relic"], "six of seven sold in one trade: doubted for one read");
  assert.deepEqual(gone(takeCounts(log(MANY), { relic: 2 }, 2000)), []);
  assert.deepEqual(gone(takeCounts(log(400), { relic: 99 }, 2000)), ["relic"]);
  assert.deepEqual(gone(takeCounts(log(400), { relic: 100 }, 2000)), [], "a quarter left");
});

test("a usual evening that leaves under a quarter is doubted, and believed at the next read", () => {
  // 80 spare Prime parts traded for ducats down to 15; the next read has a few more sold.
  const evening = takeCounts({ at: 1000, counts: { primePart: 80 } }, { primePart: 15 }, 2000);
  assert.deepEqual(gone(evening), ["primePart"]);
  assert.deepEqual(takeCounts(evening, { primePart: 12 }, 3000), { at: 3000, counts: { primePart: 12 } });
});

test("kinds counted apart: one gone is doubted alone, however many of the other are left", () => {
  const one = (counts: ReadCounts["counts"], now: ReadCounts["counts"]) => gone(takeCounts({ at: 1000, counts }, now, 2000));
  assert.deepEqual(one({ part: 9, primePart: 300 }, { part: 0, primePart: 300 }), ["part"]);
  assert.deepEqual(one({ part: 300, primePart: 9 }, { part: 300, primePart: 0 }), ["primePart"]);
  assert.deepEqual(one({ blueprint: 300, primeBlueprint: 9 }, { blueprint: 300, primeBlueprint: 0 }), ["primeBlueprint"]);
  assert.deepEqual(one({ mod: 900, arcane: 9 }, { mod: 900, arcane: 0 }), ["arcane"]);
  assert.deepEqual(one({ rankedMod: 90, rankedArcane: 9 }, { rankedMod: 90, rankedArcane: 0 }), ["rankedArcane"]);
});

test("a few of each, all gone together, are doubted by what they add up to", () => {
  const few = { melee: 3, primary: 3, secondary: 3 };
  const none = { melee: 0, primary: 0, secondary: 0 };
  const missed = takeCounts({ at: 1000, counts: few }, none, 2000);
  assert.deepEqual(gone(missed), ["melee", "primary", "secondary"]);
  assert.deepEqual(takeCounts(missed, none, 3000), { at: 3000, counts: none }, "a later read is believed");
  assert.deepEqual(gone(takeCounts({ at: 1000, counts: few }, { ...few, melee: 0 }, 2000)), [], "three gone of nine is a sale");
  assert.deepEqual(gone(takeCounts({ at: 1000, counts: { mod: 600, arcane: 3 } }, { mod: 0, arcane: 3 }, 2000)), ["mod"], "what is still there isn't doubted");
});

test("parts are Prime or ordinary by their own path, however they are filed", () => {
  const row = (item_id: string, category: string): InventoryRow => ({ item_id, name: "Example", category, quantity: 1, mastered: false, image_name: null, rank: null, max_rank: null });
  const m = buildModel({ ...demo, inventory: [row("/Lotus/Types/Recipes/Weapons/WeaponParts/ExamplePrimeBarrel", "blueprint"), row("/Lotus/Types/Recipes/Weapons/WeaponParts/ExampleBarrel", "blueprint"), row("/Lotus/Types/Recipes/Weapons/ExamplePrimeBlueprint", "prime_part"), row("/Lotus/Types/Recipes/Weapons/ExampleBlueprint", "blueprint"), row("/Lotus/Weapons/Example/ExampleGun", "weapon")] });
  const { primePart, part, primeBlueprint, blueprint, weapon } = kindCounts(m);
  assert.deepEqual({ primePart, part, primeBlueprint, blueprint, weapon }, { primePart: 1, part: 1, primeBlueprint: 1, blueprint: 1, weapon: 1 });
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
  assert.deepEqual(readCountsOf({ at: 5, counts: { relic: 4, part: -1, other: 3 }, missing: { rankedMod: { had: 9, at: 5, reads: 1 }, weapon: 4 } }), { at: 5, counts: { relic: 4 }, missing: { rankedMod: { had: 9, at: 5, reads: 1 } } });
});
