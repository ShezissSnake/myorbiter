// Builds: a built kitgun, zaw, MOA or hound is held under the built gear's own path, with the part
// its builds go by among its parts. What is on that copy (Catalyst or Reactor, Exilus, Forma) is
// read as on any other weapon's; a kitgun's only for the kind shown, Secondary or Primary. MyOrbiter
// suggests builds for a MOA or a hound, and none for a kitgun or a zaw.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "./wikiFiles";
import { buildModel } from "../src/lib/core/model";
import type { GearCopy } from "../src/lib/core/notNeeded";
import type { Bundle } from "../src/lib/core/types";
import { bestCopy, missing, tierOf, type Build, type GearKind, type MissingReport } from "../src/lib/core/builds";
import { canSuggest, modIndex, ownedFrom, suggest, toBuild } from "../src/lib/core/builds/suggest";
import { arrange, buildableItems, buildTabs, copyTier, openTab, SITES_TAB, startingItems } from "../src/lib/core/buildsPage";

const demo = JSON.parse(readFileSync(new URL("../demo/dev-bundle.json", import.meta.url), "utf8")) as Bundle;
const named = (name: string) => demo.catalog.find((c) => c.name === name && !/PvPVariant/.test(c.uniqueName))!.uniqueName;
const LEX = named("Lex Prime");
const CATCHMOON = named("Catchmoon");
const GAZE = named("Gaze");
const BALLA = named("Balla");
const PARA = named("Para Moa");
const DORMA = named("Dorma Hound");
const PRISM = "/Lotus/Weapons/Sentients/OperatorAmplifiers/Set1/Barrel/SentAmpSet1BarrelPartA";

const SECONDARY = "/Lotus/Weapons/SolarisUnited/Secondary/LotusModularSecondary";
const PRIMARY = "/Lotus/Weapons/SolarisUnited/Primary/LotusModularPrimary";
const ZAW = "/Lotus/Weapons/Ostron/Melee/LotusModularMelee";
const MOA = "/Lotus/Types/Friendly/Pets/MoaPets/MoaPetPowerSuit";
const HOUND = "/Lotus/Types/Friendly/Pets/ZanukaPets/ZanukaPetAPowerSuit";
const AMP = "/Lotus/Weapons/Sentients/OperatorAmplifiers/OperatorAmpWeapon";

/** The feature bits: a Catalyst or Reactor, the Exilus slot, gilded. */
const DOUBLED = 1, EXILUS = 2, GILDED = 8;
const MODS = ["Hornet Strike", "Barrel Diffusion", "Lethal Torrent", "Pistol Gambit", "Convulsion", "Heated Charge", "Primed Target Cracker", "Split Chamber"].map((n) => ({ path: demo.catalog.find((c) => c.name === n && c.category === "Mods")!.uniqueName }));

const built = (type: string, s: string, part: string, f = GILDED | DOUBLED, p = 4): GearCopy => ({ type, s, f, p, m: [part] });
const modelOf = (gear: GearCopy[] | null) => buildModel({ observed_at: null, inventory: [], catalog: demo.catalog, relics: [], prices: null }, undefined, null, null, null, null, gear);
const buildOf = (item: string, kind: GearKind): Build => ({ id: "t", item, kind, mods: MODS, exilus: MODS[0], arcanes: [], shards: [], source: "mine", importedAt: 0 });
const line = (r: MissingReport, kind: string) => r.lines.find((l) => l.kind === kind)!;

test("a built kitgun, zaw, MOA or hound: its Catalyst or Reactor and Forma are on the copy, as on any weapon", () => {
  const rows: [string, string, GearKind, GearCopy][] = [
    ["Lex Prime", LEX, "secondary", { type: LEX, s: "Pistols", f: DOUBLED, p: 4 }],
    ["kitgun, secondary", CATCHMOON, "secondary", built(SECONDARY, "Pistols", CATCHMOON)],
    ["kitgun, primary", CATCHMOON, "primary", built(PRIMARY, "LongGuns", CATCHMOON)],
    ["zaw", BALLA, "melee", built(ZAW, "Melee", BALLA)],
    ["MOA", PARA, "companion", built(MOA, "MoaPets", PARA)],
    ["hound", DORMA, "companion", built(HOUND, "MoaPets", DORMA)],
  ];
  for (const [what, item, kind, copy] of rows) {
    const r = missing(buildOf(item, kind), modelOf([copy]));
    assert.equal(r.copy, copy, `${what}: the copy`);
    assert.equal(line(r, "catalyst").have, "ok", `${what}: ${line(r, "catalyst").text}`);
    assert.equal(line(r, "catalyst").text, "Already on your copy.", what);
    assert.equal(line(r, "forma").onCopy, 4, what);
    assert.match(line(r, "forma").text, / Your copy has 4 already /, what);
    assert.equal(copyTier(bestCopy([copy], item, kind)), "medium", `${what}: the tier the copy stands at`);
  }
});

test("what isn't on the built copy is still missing, and the copy furthest along is the one read", () => {
  const bare = built(SECONDARY, "Pistols", CATCHMOON, GILDED, 0);
  const r = missing(buildOf(CATCHMOON, "secondary"), modelOf([bare]));
  assert.equal(line(r, "catalyst").have, "missing");
  assert.equal(line(r, "exilus").have, "missing");
  assert.equal(line(r, "forma").onCopy, 0);
  const far = built(SECONDARY, "Pistols", CATCHMOON, GILDED | DOUBLED | EXILUS, 2);
  const both = missing(buildOf(CATCHMOON, "secondary"), modelOf([bare, far]));
  assert.equal(both.copy, far);
  assert.equal(line(both, "exilus").text, "Already on your copy.");
});

test("another chamber's kitgun isn't this one's copy, and no gear read stays unknown", () => {
  assert.equal(bestCopy([built(SECONDARY, "Pistols", GAZE)], CATCHMOON, "secondary"), null);
  const r = missing(buildOf(CATCHMOON, "secondary"), modelOf(null));
  assert.equal(line(r, "catalyst").have, "unknown");
  assert.equal(line(r, "forma").onCopy, null);
});

test("a kitgun's copy counts only for the kind shown", () => {
  const primary = built(PRIMARY, "LongGuns", CATCHMOON);
  const secondary = built(SECONDARY, "Pistols", CATCHMOON, GILDED, 1);
  const gear = [primary, secondary];
  assert.equal(bestCopy(gear, CATCHMOON, "secondary"), secondary);
  assert.equal(bestCopy(gear, CATCHMOON, "primary"), primary);
  assert.equal(bestCopy([primary], CATCHMOON, "secondary"), null, "a primary's Catalyst isn't on a secondary");
  assert.equal(bestCopy(gear, CATCHMOON), primary, "no kind asked for: whichever is furthest along");
  // A copy read without its section goes by its path.
  const { s: _, ...noSection } = primary;
  assert.equal(bestCopy([noSection], CATCHMOON, "primary"), noSection);
  assert.equal(bestCopy([noSection], CATCHMOON, "secondary"), null);
  // A site's build is listed under both kinds: the kind shown decides, not its own.
  const site = buildOf(CATCHMOON, "secondary");
  assert.equal(missing(site, modelOf(gear)).copy, secondary);
  assert.equal(missing(site, modelOf(gear), { kind: "primary" }).copy, primary);
});

test("a MOA's or a hound's page opens on the suggestion for its copy's tier; a kitgun or a zaw has no suggestion to open on", () => {
  const index = modIndex(demo.catalog);
  const catalog = new Map(demo.catalog.map((c) => [c.uniqueName, c]));
  for (const [item, type] of [[PARA, MOA], [DORMA, HOUND]]) {
    const it = catalog.get(item)!;
    const of = (tier: "low" | "medium") => toBuild(suggest(it, tier, ownedFrom([]), index, 0)) as unknown as Build;
    const tabs = buildTabs(arrange([], [], { low: of("low"), medium: of("medium") }, (b) => tierOf(b, it, catalog, "companion")), []);
    const copy = built(type, "MoaPets", item);
    assert.equal(openTab(tabs, `live:${copyTier(bestCopy([copy], item, "companion")) ?? "low"}`), "live:medium", it.name);
  }
  for (const item of [CATCHMOON, GAZE, BALLA]) assert.equal(canSuggest(catalog.get(item)!), false, catalog.get(item)!.name);
  assert.equal(openTab([], "live:low"), SITES_TAB, "no saved build, no suggestion, no site's build");
});

test("the list of your most built gear leaves modular gear out, whatever Forma is on it", () => {
  const modular = [CATCHMOON, BALLA, PARA, DORMA];
  const items = buildableItems(demo.catalog, (u) => (u === LEX || modular.includes(u) ? 1 : 0));
  assert.equal(items.filter((x) => x.owned).length, 5);
  assert.deepEqual(startingItems(items, (u) => (modular.includes(u) ? 7 : 1)).map((x) => x.name), ["Lex Prime"]);
});

test("an amp takes no Catalyst or Forma: nothing is said of one on its copy", () => {
  assert.equal(bestCopy([built(AMP, "OperatorAmps", PRISM, GILDED, 0)], PRISM, "amp"), null);
});

test("the page asks for the copy of the kind it shows", () => {
  const page = readFileSync(new URL("../src/lib/tabs/Builds.svelte", import.meta.url), "utf8");
  assert.match(page, /const copy = \$derived\(pick \? bestCopy\(model\.gear, pick, kind\) : null\);/);
  assert.match(page, /copyTierOf\(bestCopy\(model\.gear, u, chamberKind\)\)/);
  assert.match(page, /missing\(b, model, \{ tier: tierFor\(b\), kind: kind! \}\)/);
  assert.match(page, /missing\(b, model, \{ tier: t, kind: k \}\)/);
});
