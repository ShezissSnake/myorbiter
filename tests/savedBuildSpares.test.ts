// The copy of a mod a saved build uses is never offered as spare: not by the plan, not by the last
// check on an automatic listing, not in any page's count, and each says which build keeps it. It can
// still be listed by hand, with a word about the build first. Nothing here offers more than the keep
// rules did without builds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel, type Model } from "../src/lib/core/model";
import { bulkPlan, provenSpare, sellTargets, type BulkContext } from "../src/lib/core/bulk";
import * as guards from "../src/lib/core/listGuard";
import { indexItems, type BookOrder, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { arcaneRows, modRows, modSpares, spareOf } from "../src/lib/core/views";
import { spareRows, defaultSellChoices } from "../src/lib/core/spares";
import { spareBeyond } from "../src/lib/core/modText";
import { defaultSparesRules } from "../src/lib/core/sparesRules";
import { defaultAdvice } from "../src/lib/backend";
import { missing } from "../src/lib/core/builds";
import type { Build, BuildMod } from "../src/lib/core/builds/types";
import type { Bundle, CatalogItem, InventoryRow } from "../src/lib/core/types";

const NOW = Date.UTC(2026, 10, 4, 8, 0, 0);
const RAGE = "/Lotus/Upgrades/Mods/Warframe/DualStat/CorruptedPowerStrengthPowerDurationMod";
const FURY = "/Lotus/Upgrades/CosmeticEnhancers/Offensive/ExampleArcane";
const FRAME = "/Lotus/Powersuits/Rhino/RhinoPrime";
const GUN = "/Lotus/Weapons/Tenno/Rifle/Rifle";
const LATO = "/Lotus/Weapons/Tenno/Pistol/LatoPrime";

const catalog = [
  { uniqueName: RAGE, name: "Blind Rage", category: "Mods", rarity: "Rare", maxRank: 10, tradable: true },
  { uniqueName: FURY, name: "Example Arcane", category: "Arcanes", rarity: "Rare", maxRank: 5, tradable: true },
  { uniqueName: FRAME, name: "Rhino Prime", category: "Warframes", masterable: true },
  { uniqueName: GUN, name: "Braton", category: "Primary", masterable: true },
  { uniqueName: LATO, name: "Lato Prime", category: "Secondary", masterable: true },
] as CatalogItem[];
const row = (path: string, name: string, category: string, quantity: number, extra: Partial<InventoryRow> = {}): InventoryRow => ({ item_id: path, name, category, quantity, mastered: false, image_name: null, rank: null, max_rank: null, ...extra });
/** Copies of Blind Rage: [rank, copies, installed]. */
type Copies = [number, number, number?][];
const rage = (copies: Copies) => copies.map(([rank, n, equipped]) => row(rank ? `${RAGE}#${rank}` : RAGE, "Blind Rage", "mod", n, { rank, max_rank: 10, ...(equipped ? { equipped } : {}) }));
const bundle = (inventory: InventoryRow[]): Bundle => ({
  observed_at: Math.floor(NOW / 1000) - 600,
  inventory: [...inventory, row(LATO, "Lato Prime", "weapon", 1, { mastered: true })],
  catalog,
  relics: [],
  prices: { prices: { "Blind Rage": 20, "Example Arcane": 10 }, max_rank_prices: { "Blind Rage": 60, "Example Arcane": 200 }, trade_rate: { "Blind Rage": [30, 22, ""], "Example Arcane": [30, 22, ""] } },
});
let ids = 0;
const saved = (rank: number | null, extra: Partial<Build> = {}): Build => ({ id: `b${ids++}`, item: FRAME, kind: "warframe", mods: [{ path: RAGE, ...(rank == null ? {} : { rank }) }], arcanes: [], shards: [], source: "mine", importedAt: 1, ...extra });
const model = (copies: Copies, builds: Build[], more: InventoryRow[] = []): Model => (buildModel as (...a: unknown[]) => Model)(bundle([...rage(copies), ...more]), undefined, null, null, null, null, null, null, null, builds);

const items: MarketItem[] = [
  { id: "rage", slug: "blind_rage", gameRef: RAGE, name: "Blind Rage", maxRank: 10, subtypes: null, tags: ["mod", "rare", "warframe"] },
  { id: "arcane", slug: "example_arcane", gameRef: FURY, name: "Example Arcane", maxRank: 5, subtypes: null, tags: ["arcane_enhancement", "rare"] },
];
const index = indexItems(items);
const advice = defaultAdvice();
const rules = defaultSparesRules();
const seller = (platinum: number, rank: number): BookOrder => ({ id: `s${rank}`, type: "sell", platinum, quantity: 1, rank, subtype: null, visible: true, user: { id: `u${rank}`, ingameName: "ExamplePlayer", status: "ingame", platform: "pc", crossplay: true } });
const order = (quantity: number, rank: number): MyOrder => ({ id: `mine${rank}`, itemId: "rage", type: "sell", platinum: 40, quantity, rank, subtype: null, visible: true, updatedAt: null });
const plan = (m: Model, orders: MyOrder[] = []) => {
  const c: BulkContext = { model: m, index, orders, me: { id: "me", platform: "pc", crossplay: true }, books: { blind_rage: Array.from({ length: 11 }, (_, r) => seller(20 + r, r)) }, minPrice: 1, minShare: 0.5, floors: {}, paused: {}, sell: defaultSellChoices(), advice, now: NOW };
  return bulkPlan(c, rules, sellTargets(m, rules, advice, index, defaultSellChoices()));
};
const created = (m: Model, orders: MyOrder[] = []) => plan(m, orders).flatMap((a) => (a.type === "create" ? [`R${a.rank} x${a.quantity}`] : []));
const ctx = (m: Model) => ({ model: m, index, sell: defaultSellChoices(), advice, rules, now: NOW });
const guard = (m: Model, rank: number, quantity: number, manual = false) => guards.guardListing(ctx(m), { item: items[0], rank, subtype: null, quantity, platinum: 30, manual });
const why = (g: guards.GuardResult) => (g.ok ? "" : g.why);
const spares = (m: Model) => Object.fromEntries(modSpares(modRows(m)[0]).map((r) => [r.rank, r.count]));

const WORKED: Copies = [[10, 1], [7, 1], [0, 1]];

test("the copy a saved build uses isn't spare, on every page's count", () => {
  assert.deepEqual(spares(model(WORKED, [])), { 7: 1 }, "without a build, the rank 7 copy is spare");
  const m = model(WORKED, [saved(7)]);
  assert.deepEqual(spares(m), {});
  assert.equal(modRows(m)[0].extras, 0);
  assert.deepEqual(spareOf(m, "Blind Rage", ["mod"], null, RAGE), { rank: 0, quantity: 0 });
  const seven = spareRows(m, index).find((r) => r.name === "Blind Rage" && r.rank === 7)!;
  assert.equal(seven.spare, 0);
  assert.match(seven.why, /your saved build for Rhino Prime/);
});

test("the plan and the last check keep it, and say which build does", () => {
  const m = model(WORKED, [saved(7, { title: "Steel Path" })]);
  assert.deepEqual(created(m), []);
  const line = plan(m).find((a) => a.type === "skip" && a.rank === 7);
  assert.match(line?.type === "skip" ? line.why : "", /your saved build "Steel Path" for Rhino Prime/i);
  assert.equal(guard(model(WORKED, []), 7, 1).ok, true, "without a build it goes");
  assert.match(why(guard(m, 7, 1)), /your saved build for Rhino Prime uses/i);
  assert.doesNotMatch(why(guard(m, 7, 1)), /Steel Path/, "a build's title is the player's own text: not in the log");
});

test("by hand it still goes, and the form and Orders say first which build uses it", () => {
  const m = model(WORKED, [saved(7)]);
  assert.equal(guard(m, 7, 1, true).ok, true);
  const now = guards.spareNow(ctx(m), items[0], 7, null, [])!;
  assert.equal(now.free, 1, "the last check lets it go");
  assert.equal(now.spare, 0, "but it isn't called spare");
  assert.match(now.kept ?? "", /your saved build for Rhino Prime/i);
  assert.match(guards.cantTellLine({ model: m, index }, items[0], 1, now) ?? "", /your saved build for Rhino Prime uses/i);
  assert.match(guards.raiseLine({ model: m, index }, items[0], 1, now) ?? "", /your saved build for Rhino Prime uses/i);
  // Two at that rank: one goes without a word, the second is the build's.
  const two = model([[10, 1], [7, 2], [0, 1]], [saved(7)]);
  const free = guards.spareNow(ctx(two), items[0], 7, null, [])!;
  assert.deepEqual([free.free, free.spare], [2, 1]);
  assert.equal(guards.cantTellLine({ model: two, index }, items[0], 1, free), null);
  assert.match(guards.cantTellLine({ model: two, index }, items[0], 2, free) ?? "", /saved build/);
});

test("two at the build's rank: one goes, and the plan's line names the build that keeps the other", () => {
  const m = model([[10, 1], [7, 2], [0, 1]], [saved(7)]);
  assert.deepEqual(created(m), ["R7 x1"]);
  const line = plan(m).find((a) => a.type === "create");
  assert.match(line?.type === "create" ? line.why : "", /your saved build for Rhino Prime/);
  assert.match(why(guard(m, 7, 2)), /Only 1 can go/);
});

test("a line that is sent never carries a build's title: its words go to the log", () => {
  const two = model([[10, 1], [7, 2], [0, 1]], [saved(7, { title: "Steel Path" })]);
  // Builds that want ranks 7 and 8 use both rank 7 copies: a listing of both is lowered to the one the rule leaves.
  const lowered = plan(model([[7, 2], [0, 1]], [saved(7, { title: "Steel Path" }), saved(8, { title: "Steel Path" })]), [order(2, 7)]);
  const sent = [...plan(two).filter((a) => a.type === "create"), ...lowered.filter((a) => a.type === "update")];
  assert.deepEqual(sent.map((a) => a.type), ["create", "update"]);
  for (const a of sent) {
    assert.match(a.why, /your saved build for Rhino Prime/);
    assert.doesNotMatch(a.why, /Steel Path/);
  }
});

test("a listing already up when the build is saved: nothing automatic adds a copy or shows it again, the player can", () => {
  const m = model([[10, 1], [7, 2], [0, 1]], [saved(7)]);
  const mine = { itemId: "rage", rank: 7, subtype: null, quantity: 1 };
  // One more beside the one listed, then a hidden listing of both copies shown again.
  const more = (manual: boolean) => guards.guardListing(ctx(m), { item: items[0], rank: 7, subtype: null, quantity: 1, platinum: 30, manual, listed: [mine] } as guards.GuardRequest);
  const again = (manual: boolean) => guards.guardListing(ctx(m), { item: items[0], rank: 7, subtype: null, quantity: 2, platinum: 30, manual, listedElsewhere: 0, listed: [] } as guards.GuardRequest);
  for (const ask of [more, again]) {
    assert.match(why(ask(false)), /your saved build for Rhino Prime uses/i);
    assert.equal(ask(true).ok, true);
  }
});

test("a read that lost most mods and a saved build: what either holds back stays held back", () => {
  // Two at rank 7, one of them a build's. The read doubted: nothing goes up, comes down or is lowered.
  const at = (doubted: boolean, builds = [saved(7)]) => Object.assign(model([[10, 1], [7, 2], [0, 1]], builds), { doubted: doubted ? new Set(["rankedMod"] as const) : null });
  const both = at(true);
  assert.deepEqual(created(both), []);
  const sent = (m: Model) => plan(m, [order(2, 7)]).flatMap((a) => (a.type === "skip" ? [] : [`${a.type} ${a.type === "update" ? a.quantity : ""}`]));
  assert.deepEqual(sent(both), [], "a listing of both stays as listed");
  assert.match(plan(both, [order(2, 7)]).flatMap((a) => (a.type === "skip" && a.rank === 7 ? [a.why] : [])).join(), /read looks incomplete/);
  for (const n of [1, 2]) assert.match(why(guard(both, 7, n)), /read looks incomplete/);
  assert.deepEqual(spares(both), { 7: 1 }, "the build's copy isn't counted as spare meanwhile");
  assert.match(guards.spareNow(ctx(both), items[0], 7, null, [])!.build!.line, /your saved build for Rhino Prime uses/i);
  // Each rule alone: a later read agrees, and the build still keeps its copy; no build, and the read still holds all.
  assert.deepEqual(created(at(false)), ["R7 x1"]);
  assert.deepEqual(sent(at(false)), ["update 1"]);
  assert.equal(guard(at(false), 7, 1).ok, true);
  assert.match(why(guard(at(false), 7, 2)), /your saved build for Rhino Prime uses/i);
  assert.deepEqual([created(at(true, [])), sent(at(true, []))], [[], []]);
  assert.match(why(guard(at(true, []), 7, 1)), /read looks incomplete/);
});

test("one copy serves several builds; different ranks take a copy each; the nearest copy below is the one ranked up", () => {
  assert.deepEqual(spares(model([[10, 1], [7, 2], [0, 1]], [saved(7), saved(7, { item: GUN, kind: "primary" })])), { 7: 1 });
  assert.deepEqual(spares(model([[10, 1], [7, 1], [5, 1], [3, 1], [0, 1]], [saved(7), saved(5)])), { 3: 1 });
  assert.deepEqual(spares(model([[10, 1], [5, 1], [3, 1], [0, 1]], [saved(7)])), { 3: 1 }, "rank 5 can be ranked up to 7, rank 10 can't come down");
  assert.deepEqual(spares(model([[10, 1], [9, 1], [8, 1], [0, 1]], [saved(7)])), { 9: 1, 8: 1 }, "the unranked one serves it");
  assert.deepEqual(spares(model([[10, 3], [0, 1]], [saved(null)])), { 10: 2 }, "no rank said is max rank: the best copy serves it");
  assert.deepEqual(spares(model([[10, 1], [7, 2, 1], [0, 2]], [saved(7)])), spares(model([[10, 1], [7, 2, 1], [0, 2]], [])), "an installed copy serves it, and is never spare anyway");
});

test("a build's mods are the ones in its slots", () => {
  const nine: (BuildMod | null)[] = [...Array.from({ length: 8 }, () => null), { path: RAGE, rank: 7 }];
  assert.deepEqual(spares(model(WORKED, [saved(null, { mods: nine })])), { 7: 1 }, "past a warframe's eight slots: not in the build");
  for (const slot of ["aura", "exilus"] as const) assert.deepEqual(spares(model(WORKED, [saved(null, { mods: [], [slot]: { path: RAGE, rank: 7 } })])), {}, slot);
});

test("a listing made by hand of a build's copy stays as listed, and never offers more than before", () => {
  const m = model(WORKED, [saved(7)]);
  const actions = plan(m, [order(1, 7)]);
  assert.deepEqual(actions.filter((a) => a.type !== "skip"), []);
  assert.ok(actions.some((a) => a.type === "skip" && /saved build.*left as you listed it/i.test(a.why)));
  // One that offers more than the keep rules ever left is lowered to that, as without the build.
  const more: Copies = [[10, 1], [7, 1], [0, 3]];
  const at = (builds: Build[]) => plan(model(more, builds), [order(3, 0)]).flatMap((a) => (a.type === "update" ? [a.quantity] : []));
  assert.deepEqual(at([]), [2]);
  assert.deepEqual(at([saved(0)]), [2]);
  // Installed copies are a hard rule: what brings a listing down is worked out without the builds.
  const c = ctx(model([[10, 1, 1], [7, 2], [0, 1]], [saved(7)]));
  const none = ctx(model([[10, 1, 1], [7, 2], [0, 1]], []));
  assert.equal(provenSpare(c, "mod", items[0], 10, null)!.cap, provenSpare(none, "mod", items[0], 10, null)!.cap);
});

test("never more than without builds, at any rank, whatever is held and wanted", () => {
  let seed = 7;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 400; i++) {
    const copies: Copies = Array.from({ length: 1 + rnd(5) }, () => rnd(11)).filter((r, j, a) => a.indexOf(r) === j).map((r) => { const n = 1 + rnd(3); return [r, n, rnd(4) ? 0 : rnd(n + 1)]; });
    const builds = Array.from({ length: 1 + rnd(4) }, () => saved(rnd(12) === 11 ? null : rnd(11)));
    const [before, after] = [model(copies, []), model(copies, builds)];
    const [a, b] = [spares(before), spares(after)];
    for (const r of Object.keys(b)) assert.ok(b[r] <= (a[r] ?? 0), JSON.stringify({ copies, builds: builds.map((x) => x.mods[0]?.rank), a, b }));
    const hand = (m: Model, r: number) => provenSpare(ctx(m), "mod", items[0], r, null, true)!.spare;
    for (const [r] of copies) assert.equal(hand(after, r), hand(before, r), "by hand, as before");
    // What is left once every spare is sold still serves every rank the build cards could count as held.
    const left = copies.map(([r, n]) => row(r ? `${RAGE}#${r}` : RAGE, "Blind Rage", "mod", n - (b[r] ?? 0), { rank: r, max_rank: 10 }));
    const sold = buildModel(bundle(left));
    const have = (x: Build, m: Model) => missing(x, m).lines.find((l) => l.kind === "mod")!;
    // With every copy above the rank, the build takes another whatever is sold.
    const serves = (x: Build, m: Model) => { const l = have(x, m); return l.another ? "another" : `${l.have} from rank ${l.heldRank}`; };
    for (const x of builds) assert.equal(serves(x, sold), serves(x, after));
  }
});

test("arcanes: the maxed set kept covers a build at any rank, as a ranked arcane breaks down into its copies", () => {
  const arcanes = [row(`${FURY}#5`, "Example Arcane", "arcane", 1, { rank: 5, max_rank: 5 }), row(FURY, "Example Arcane", "arcane", 4, { max_rank: 5 })];
  const b = saved(null, { mods: [], arcanes: [{ path: FURY, rank: 3 }] });
  const m = model([], [b], arcanes);
  assert.equal(arcaneRows(m).find((r) => r.name === "Example Arcane")!.spare, 4);
  const after = buildModel(bundle([arcanes[0]]));
  assert.equal(missing(b, after).lines.find((l) => l.kind === "arcane")!.have, "ok");
});

test("Mods says which build keeps a copy", () => {
  const r = modRows(model([[10, 1], [7, 2], [0, 1]], [saved(7, { title: "Steel Path" })]))[0];
  assert.match(spareBeyond(r), /1 spare, beyond your best copy, one to give away and the copy kept for your saved build "Steel Path" for Rhino Prime/);
});

test("the app hands the model its saved builds", () => {
  assert.match(readFileSync("src/App.svelte", "utf8"), /buildModel\([^\n]*marketNames, savedNow, settings\.game\.foundryReady, gearOld\)/);
});
