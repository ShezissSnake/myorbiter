// Builds' landing and card: every saved build grouped by item, where a missing mod or arcane is
// got, and the Endo and credits ranking a build's mods takes against what the last inventory read
// holds (missing.ts, buildsPage.ts). The demo's saved builds (scripts/demo-builds.mjs) read against
// the demo's inventory.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel } from "../src/lib/core/model";
import type { Bundle, CatalogItem, InventoryRow } from "../src/lib/core/types";
import { CREDIT_BASE, ENDO_BASE, against, creditCost, endoCost, missing, sanitizeBuilds, whereFrom, type Build } from "../src/lib/core/builds";
import { buildCount, heldWord, rankCost, yourBuilds } from "../src/lib/core/buildsPage";
import { demoBuilds } from "../scripts/demo-builds.mjs";
import { CATALOG, P, build } from "./support/buildsCatalog";

const demo = JSON.parse(readFileSync(new URL("../demo/dev-bundle.json", import.meta.url), "utf8")) as Bundle;
const named = (name: string) => demo.catalog.find((c) => c.name === name && (c.category === "Mods" || c.category === "Arcanes"))!;

const row = (item_id: string, name: string, category: string, quantity: number, rank: number | null = null): InventoryRow => ({ item_id, name, category, quantity, mastered: false, image_name: null, rank, max_rank: null });

// ---------------------------------------------------------------- the rank rule

test("credits to rank a mod: the wiki's rule, beside the Endo one", () => {
  // One step from rank r costs base × 2^r.
  assert.deepEqual(ENDO_BASE, { Common: 10, Uncommon: 20, Rare: 30, Legendary: 40 });
  assert.deepEqual(CREDIT_BASE, { Common: 483, Uncommon: 966, Rare: 1_449, Legendary: 1_932 });
  for (const [rarity, base] of Object.entries(CREDIT_BASE)) for (let r = 0; r < 10; r++) assert.equal(creditCost(rarity, r, r + 1), base * 2 ** r, `${rarity} ${r}→${r + 1}`);
  assert.equal(endoCost("Common", 0, 10), 10_230);
  assert.equal(creditCost("Common", 0, 10), 494_109);
  assert.equal(endoCost("Legendary", 0, 10), 40_920);
  assert.equal(creditCost("Legendary", 0, 10), 1_976_436);
  assert.equal(creditCost("Uncommon", 0, 1), 966);
  assert.equal(creditCost("Uncommon", 5, 10), 966 * (1024 - 32));
  assert.equal(creditCost("Rare", 5, 3), 0);
  // A rarity the rule doesn't cover gives no figure, as Endo doesn't.
  assert.equal(creditCost("Peculiar", 0, 3), null);
  assert.equal(creditCost(undefined, 0, 3), null);
});

test("a build's Endo and credits: summed per mod, partial when a mod's rarity isn't covered", () => {
  const odd: CatalogItem = { uniqueName: "/Lotus/Upgrades/Mods/Test/OddMod", name: "Odd Mod", category: "Mods", type: "Primary Mod", polarity: "madurai", baseDrain: 2, maxRank: 3, rarity: "Peculiar", tradable: true };
  const bundle: Bundle = { observed_at: null, inventory: [row(P.braton, "Braton", "weapon", 1), row(`${P.serration}#5`, "Serration", "mod", 1, 5)], catalog: [...CATALOG, odd], relics: [], prices: { prices: {} } };
  const m = buildModel(bundle, undefined, null, null, null, null, []);
  const r = missing(build(P.braton, [P.serration, odd.uniqueName]), m);
  const serr = r.lines.find((l) => l.name === "Serration")!;
  assert.equal(serr.endo, 19_840);
  assert.equal(serr.credits, 966 * (1024 - 32));
  const oddLine = r.lines.find((l) => l.name === "Odd Mod")!;
  assert.equal(oddLine.endo, null);
  assert.equal(oddLine.credits, null);
  assert.equal(r.endo, r.lines.reduce((n, l) => n + (l.endo ?? 0), 0));
  assert.equal(r.credits, r.lines.reduce((n, l) => n + (l.credits ?? 0), 0));
  assert.deepEqual(r.costUnknown, ["Odd Mod"]);
  const cost = rankCost(r, { endo: 50_000, credits: 100_000 })!;
  assert.equal(cost.partial, true);
  assert.match(cost.note, /^Partial: Odd Mod not counted, its rarity not one the rule covers\./);
});

test("Endo and credits against what is held: short, enough, or not read", () => {
  assert.deepEqual(against(30_000, 20_000), { need: 30_000, held: 20_000, short: 10_000 });
  assert.deepEqual(against(30_000, 50_000), { need: 30_000, held: 50_000, short: 0 });
  assert.deepEqual(against(30_000, null), { need: 30_000, held: null, short: null });
  assert.deepEqual(against(30_000, Number.NaN), { need: 30_000, held: null, short: null });
  const r = { endo: 30_000, credits: 1_449_000, costUnknown: [] };
  const read = rankCost(r, { endo: 20_000, credits: 8_000_000 })!;
  assert.deepEqual([read.endo.need, heldWord(read.endo), read.credits.need, heldWord(read.credits), read.note], [30_000, "10,000 short", 1_449_000, "8,000,000 held", ""]);
  assert.equal(rankCost(r, { endo: 182_400, credits: 1_000_000 })!.credits.short, 449_000);
  // Without a read the page says what it can't know, and names no shortfall.
  const unread = rankCost(r, { endo: null, credits: null })!;
  assert.equal(unread.endo.short, null);
  assert.deepEqual([heldWord(unread.endo), heldWord(unread.credits)], ["held not known", "held not known"]);
  assert.equal(unread.note, "No inventory read has given your Endo and credits yet, so MyOrbiter can't say what is short.");
  assert.match(rankCost(r, { endo: 1, credits: null })!.note, /given your credits yet/);
  // Nothing to rank: no line.
  assert.equal(rankCost({ endo: 0, credits: 0, costUnknown: [] }, { endo: 1, credits: 1 }), null);
});

// ---------------------------------------------------------------- where a missing one is got

test("where a mod or arcane is got: its drop, or its family's source, and nothing guessed", () => {
  assert.equal(whereFrom(named("Primed Flow")), "Primed, from Baro Ki'Teer");
  assert.equal(whereFrom(named("Galvanized Aptitude")), "Galvanized, from the Arbitrations vendor");
  assert.equal(whereFrom(named("Power Drift")), "A Drift mod, from Lua's Halls of Ascension");
  assert.match(whereFrom(named("Arcane Guardian")) ?? "", /^Drops from Eidolon/);
  // No drop and no family the app knows a source for: none.
  assert.equal(whereFrom(named("Vitality")), null);
  // No drop and no family, but the data file names where it is got.
  assert.equal(whereFrom(named("Dreamer's Bond")), "From the Earth to Venus Junction, or Nightwave for 20 creds");
  for (const c of demo.catalog) {
    if (c.category !== "Mods" && c.category !== "Arcanes") continue;
    const w = whereFrom(c);
    if (c.category === "Arcanes" && !(c.drops ?? []).length) assert.equal(w, null, `${c.name}: an arcane with no drop names no source`);
    if (w && !(c.drops ?? []).length) assert.match(w, /^(Primed|A Daily Tribute|Umbral|Galvanized|Corrupted|An augment|A Drift|A Nightwave|Conclave|From the Earth to Venus Junction)/i, `${c.name}: ${w}`);
    // Without a drop, a family whose source the app doesn't know names none.
    if (!(c.drops ?? []).length) assert.doesNotMatch(w ?? "", /riven|amalgam|archon|sacrificial/i, `${c.name}: ${w}`);
  }
});

test("a missing mod says where it is got, or that no source is known, beside its price", () => {
  const vit = named("Vitality");
  const flow = named("Primed Flow");
  const energize = named("Arcane Energize");
  const bundle: Bundle = { observed_at: null, inventory: [row(P.rhino, "Rhino", "warframe", 1)], catalog: [...CATALOG.filter((c) => c.uniqueName !== P.vitality), { ...vit, uniqueName: P.vitality }, flow, energize], relics: [], prices: { prices: { Vitality: 3, "Primed Flow": 210 } } };
  const m = buildModel(bundle, undefined, null, null, null, null, []);
  const r = missing(build(P.rhino, [P.vitality, flow.uniqueName], { arcanes: [{ path: energize.uniqueName }] }), m);
  const line = (n: string) => r.lines.find((l) => l.name === n)!;
  assert.equal(line("Vitality").how, "No source known to MyOrbiter; about 3 platinum on warframe.market.");
  assert.equal(line("Primed Flow").how, "Primed, from Baro Ki'Teer; or about 210 platinum on warframe.market.");
  assert.match(line("Arcane Energize").how ?? "", /^Drops from Eidolon Hydrolyst/);
});

test("the Daily Tribute's Primed mods are not Baro's: their source is the Daily Tribute, with no price", () => {
  const flow = named("Primed Flow");
  const fury = { ...flow, uniqueName: "/Lotus/Upgrades/Mods/Melee/PrimedFuryTest", name: "Primed Fury" };
  const bundle: Bundle = { observed_at: null, inventory: [row(P.rhino, "Rhino", "warframe", 1)], catalog: [...CATALOG, fury, flow], relics: [], prices: { prices: { "Primed Fury": 99, "Primed Flow": 210 } } };
  const m = buildModel(bundle, undefined, null, null, null, null, []);
  const r = missing(build(P.rhino, [fury.uniqueName, flow.uniqueName]), m);
  const line = (n: string) => r.lines.find((l) => l.name === n)!;
  assert.equal(whereFrom(fury), "A Daily Tribute reward (enough days logged in), not tradable");
  assert.equal(line("Primed Fury").how, "A Daily Tribute reward (enough days logged in), not tradable.");
  assert.equal(line("Primed Flow").how, "Primed, from Baro Ki'Teer; or about 210 platinum on warframe.market.");
});

// ---------------------------------------------------------------- your builds

test("your builds: every saved build, grouped by item, newest first; no Overframe links or unknown items", () => {
  const cat = new Map(CATALOG.map((c) => [c.uniqueName, c]));
  const at = (b: Build, t: number, extra: Partial<Build> = {}): Build => ({ ...b, importedAt: t, ...extra });
  const builds = [
    at(build(P.braton, [P.serration], { id: "b1" }), 100),
    at(build(P.rhino, [P.vitality], { id: "r1" }), 200),
    at(build(P.braton, [P.splitChamber], { id: "b2" }), 50, { updatedAt: 300 }),
    at(build(P.rhino, [P.vitality], { id: "ov" }), 900, { source: { url: "https://overframe.gg/build/1/", site: "overframe.gg" } }),
    at(build(P.braton, [], { id: "gone", item: "/Lotus/Gone/Item" }), 950),
  ];
  const g = yourBuilds(builds, cat);
  assert.deepEqual(g.map((x) => x.item.uniqueName), [P.braton, P.rhino]);
  assert.deepEqual(g[0].builds.map((x) => x.build.id), ["b2", "b1"]);
  assert.equal(g[0].last, 300);
  assert.deepEqual(g[1].builds.map((x) => x.build.id), ["r1"]);
});

test("the demo's saved builds: whole, on items the demo knows, a mix against its inventory", () => {
  const raw = demoBuilds(Date.UTC(2026, 0, 31));
  const saved = sanitizeBuilds(raw);
  assert.equal(saved.length, raw.length, "every demo build survives the settings' cleaning");
  const m = buildModel(demo, undefined, null, null, null, null, null);
  const groups = yourBuilds(saved, m.catalogByUnique);
  assert.equal(groups.reduce((n, g) => n + g.builds.length, 0), saved.length, "every demo build is listed");
  assert.ok(groups.length >= 6, "spread over enough items that Also often built still shows");
  assert.ok(groups.some((g) => g.builds.length > 1), "an item with more than one build");
  const reports = saved.map((b) => missing(b, m));
  for (const [i, b] of saved.entries()) {
    for (const p of [b.aura?.path, ...b.mods.map((x) => x?.path), ...b.arcanes.map((x) => x.path)]) if (p) assert.ok(m.catalogByUnique.get(p), `${b.id}: ${p}`);
    assert.ok(reports[i].lines.length > 0);
    // Each row's count of what is missing: the lines short or missing, of all it takes.
    const n = buildCount(reports[i]);
    assert.equal(n.todo, reports[i].lines.filter((l) => l.have === "short" || l.have === "missing").length, b.id);
    // `of` counts the lines MyOrbiter could check; those it couldn't (unknown) are said apart, not counted as done.
    assert.equal(n.unchecked, reports[i].lines.filter((l) => l.have === "unknown").length, b.id);
    assert.equal(n.have, reports[i].lines.filter((l) => l.have === "ok").length, b.id);
    assert.equal(n.have + n.todo, n.of, b.id);
    assert.equal(n.of + n.unchecked, reports[i].lines.length, b.id);
    assert.equal(n.endo, reports[i].endo);
    assert.equal(n.partial, false);
  }
  assert.ok(reports.some((r) => r.todo === 0 && r.endo === 0 && r.credits === 0), "one complete and ranked");
  assert.ok(reports.some((r) => r.todo >= 4), "one far off");
  assert.ok(reports.some((r) => r.lines.find((l) => l.kind === "item")?.have === "missing"), "one for an item the account hasn't got");
  // The Endo and credits the demo's TennoScope report gives: one build takes more than both.
  const held = (JSON.parse(readFileSync(new URL("../demo/dev-tennoscope.json", import.meta.url), "utf8")) as { report: { endo: number; credits: number } }).report;
  assert.ok(reports.some((r) => r.endo > held.endo && r.credits > held.credits), "one build short of Endo and credits");
  assert.ok(reports.every((r) => r.costUnknown.length === 0), "every demo mod's rarity is one the rule covers");
});
