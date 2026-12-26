// The Builds page's own logic (src/lib/core/buildsPage.ts): which items take a build, the item
// search, the tiers' order, ages and sources in words, the links out, the whisper, the paste's fixes
// and MyOrbiter's suggestion's loadout.
import { test } from "node:test";
import "./wikiFiles";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ago, ageLine, arrange, basedOnLine, basisFrom, replaceBuild, copyOfSuggestion, copyTier, editedInPlace, heldElsewhere, helminthFrom, hiddenByAge, noxRows, buildableItems, buildKindOf, cheapestSeller, helminthShow, kindLabelOf, noxUrl, overframeUrl, placeIn, recentItems, rivenShort, searchItems, shardSlots, startingItems, slugOf, sourceName, withItLines, type BuildableItem } from "../src/lib/core/buildsPage";
import { sanitizeBuilds, tierOf, type Build, type Tier, type TierResult } from "../src/lib/core/builds";
import { recipeItems } from "../src/lib/core/recipes";
import type { BookOrder } from "../src/lib/core/market";
import type { CatalogItem } from "../src/lib/core/types";
import { CAT, P, NOW, DAY } from "./support/buildsCatalog";

/** A bare build to sort: a Braton's, pasted now, with whatever's given. */
const build = (x: Partial<Build> = {}): Build => ({ id: Math.random().toString(36).slice(2), item: P.braton, kind: "primary", mods: [], arcanes: [], shards: [], source: "pasted", importedAt: NOW, ...x });

const fixture = JSON.parse(readFileSync(new URL("./fixtures/builds-catalog.json", import.meta.url), "utf8")) as { catalog: CatalogItem[] };

test("what takes a build: gear of every kind, modular gear by its recipe's part, not mods, parts or K-Drives", () => {
  const k = (x: Partial<CatalogItem>) => buildKindOf({ uniqueName: "/x", category: "", ...x } as CatalogItem);
  assert.equal(k({ category: "Warframes", type: "Warframe", productCategory: "Suits" }), "warframe");
  assert.equal(k({ category: "Warframes", type: "Necramech", productCategory: "MechSuits" }), "necramech");
  assert.equal(k({ category: "Melee", type: "Exalted Weapon" }), "exalted");
  assert.equal(k({ category: "Primary", type: "Companion Weapon", productCategory: "SentinelWeapons" }), "companionWeapon");
  assert.equal(k({ category: "Arch-Gun", productCategory: "SpaceGuns" }), "archgun");
  assert.equal(k({ category: "Arch-Melee", productCategory: "SpaceMelee" }), "archmelee");
  assert.equal(k({ category: "Archwing", productCategory: "SpaceSuits" }), "archwing");
  assert.equal(k({ category: "Primary", productCategory: "OperatorAmps" }), "amp");
  assert.equal(k({ uniqueName: "/x/Blueprint", category: "Primary" }), null);
  // Modular: the recipe's part is the item; a grip or loader takes no build of its own.
  const [chamber] = recipeItems().filter((r) => r.family === "kitgun");
  assert.equal(k({ uniqueName: chamber.unique, category: "Misc", type: "Kitgun Component", productCategory: "Pistols" }), "secondary");
  assert.equal(k({ uniqueName: "/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/Handle/SUModularSecondaryHandleAPart", category: "Misc", type: "Kitgun Component", productCategory: "Pistols" }), null);
  const zaw = recipeItems().find((r) => r.family === "zaw")!;
  assert.equal(k({ uniqueName: zaw.unique, category: "Melee", type: "Zaw Component", productCategory: "Pistols" }), "melee");
  const moa = recipeItems().find((r) => r.family === "moa")!;
  assert.equal(k({ uniqueName: moa.unique, category: "Pets", type: "Pets", productCategory: "Pistols" }), "companion");
  assert.equal(k({ uniqueName: "/Lotus/Types/Friendly/Pets/MoaPets/MoaPetParts/MoaPetEngineSomething", category: "Pets", type: "Pets", productCategory: "Pistols" }), null);
  assert.equal(k({ uniqueName: "/Lotus/Types/Vehicles/Hoverboard/Board", category: "Misc", type: "K-Drive Component" }), null);
});

test("kinds read as the game says them, a modular part as what it is", () => {
  assert.equal(kindLabelOf({ uniqueName: "/x", type: "Rifle" }, "primary"), "Primary · Rifle");
  assert.equal(kindLabelOf({ uniqueName: "/x", type: "Melee" }, "melee"), "Melee");
  assert.equal(kindLabelOf({ uniqueName: "/x", type: "Necramech" }, "necramech"), "Necramech");
  const chamber = recipeItems().find((r) => r.family === "kitgun")!;
  assert.equal(kindLabelOf({ uniqueName: chamber.unique, type: "Kitgun Component" }, "secondary"), "Kitgun chamber");
});

test("the item list: every buildable item once, yours first, then by name", () => {
  const owned = new Set([P.rhino]);
  const list = buildableItems(fixture.catalog, (u) => (owned.has(u) ? 1 : 0));
  assert.ok(list.length >= 10);
  assert.ok(!list.some((x) => x.name === "Serration"), "no mods");
  const rhino = list.find((x) => x.name === "Rhino Prime");
  assert.equal(list.length, new Set(list.map((x) => x.name)).size, "one per name");
  assert.ok(list.find((x) => x.name === "Voidrig")?.kind === "necramech");
  assert.equal(rhino?.unique, P.rhino, "the fixture holds the item that is owned");
  assert.equal(list[0].name, "Rhino Prime", "yours first");
});

test("the item search: names starting with it, then a word starting with it, then containing it; yours first at each step", () => {
  const x = (name: string, owned = false): BuildableItem => ({ unique: `/${name}`, name, kind: "primary", label: "Primary", owned, modular: false });
  const items = [x("Soma"), x("Soma Prime", true), x("Kuva Soma"), x("Akjagara"), x("Lesion"), x("Kuva Somatic")];
  assert.deepEqual(searchItems(items, "soma").map((i) => i.name), ["Soma Prime", "Soma", "Kuva Soma", "Kuva Somatic"]);
  assert.deepEqual(searchItems(items, "  SOMA p").map((i) => i.name), ["Soma Prime"]);
  assert.deepEqual(searchItems(items, "jag").map((i) => i.name), ["Akjagara"]);
  assert.equal(searchItems(items, "").length, items.length);
  assert.deepEqual(searchItems(items, "zzz"), []);
});

test("recent items: opened this session first, then those with builds, newest first, no repeats", () => {
  const b = (item: string, at: number) => build({ item, importedAt: at });
  assert.deepEqual(recentItems(["/a", "/b"], [b("/c", NOW - DAY), b("/b", NOW), b("/d", NOW - 2 * DAY)]), ["/a", "/b", "/c", "/d"]);
  assert.equal(recentItems([], Array.from({ length: 20 }, (_, i) => b(`/${i}`, NOW - i)), 5).length, 5);
});

test("each tier: favourites, then yours, then a site's by votes, then MyOrbiter's suggestion", () => {
  const t = (tier: Tier) => ({ tier }) as TierResult;
  const tiers = new Map<string, Tier>();
  const at = (b: Build) => t(tiers.get(b.id) ?? "low");
  const mk = (id: string, tier: Tier, x: Partial<Build> = {}) => {
    tiers.set(id, tier);
    return build({ id, ...x });
  };
  const saved = [mk("pasted", "low", { source: "pasted" }), mk("fav", "low", { favourite: true, source: "pasted" }), mk("mine", "medium", { source: "mine" }), mk("savedOrbiter", "low", { source: "orbiter" })];
  const site = [mk("s1", "low", { source: { url: "https://x/1", site: "Nox's Frame" }, votes: 3 }), mk("s2", "low", { source: { url: "https://x/2", site: "Nox's Frame" }, votes: 40 }), mk("pasted", "low")];
  const sug = { low: mk("o-low", "medium", { source: "orbiter", madeFor: "low" }), high: build({ id: "savedOrbiter", source: "orbiter" }) };
  const r = arrange(saved, site, sug, at);
  assert.deepEqual(r.low.map((s) => s.build.id), ["fav", "pasted", "s2", "s1", "savedOrbiter", "o-low"]);
  // The suggestion stays in the tab it was made for. A saved (or starred) copy of it doesn't hide it:
  // the copy is a snapshot, while the live one changes with the collection and keeps its variant
  // picker, so the live one shows too, with the copy noted for its card to say so.
  assert.deepEqual(r.medium.map((s) => s.build.id), ["mine"]);
  assert.deepEqual(r.high.map((s) => s.build.id), ["savedOrbiter"]);
  assert.equal(r.high[0].saved, false);
  assert.equal(r.high[0].copy?.id, "savedOrbiter", "saved under its id, as saving did before, with the same mods");
  assert.equal(r.low.find((s) => s.build.id === "o-low")?.copy, undefined);
  assert.deepEqual(r.low.map((s) => s.place), ["favourite", "saved", "site", "site", "orbiter", "orbiter"]);
  assert.deepEqual(r.low.map((s) => s.saved), [true, true, false, false, true, false]);
});

test("ages and sources in words", () => {
  assert.equal(ago(NOW, NOW), "today");
  assert.equal(ago(NOW - DAY, NOW), "yesterday");
  assert.equal(ago(NOW - 5 * DAY, NOW), "5 days ago");
  assert.equal(ago(NOW - 21 * DAY, NOW), "3 weeks ago");
  assert.equal(ago(NOW - 130 * DAY, NOW), "4 months ago");
  assert.equal(ago(NOW - 400 * DAY, NOW), "a year ago");
  assert.equal(ago(NOW - 800 * DAY, NOW), "2 years ago");
  assert.equal(ageLine(build({ importedAt: NOW - 2 * DAY }), NOW), "added 2 days ago");
  assert.equal(ageLine(build({ importedAt: NOW, updatedAt: NOW - 40 * DAY }), NOW), "updated 5 weeks ago");
  assert.equal(sourceName("pasted"), "Pasted");
  assert.equal(sourceName("mine"), "Yours");
  assert.equal(sourceName("orbiter"), "MyOrbiter's suggestion");
  assert.equal(sourceName({ url: "https://noxsframe.com/builds/x", site: "Nox's Frame" }), "Nox's Frame");
});

test("links out: Nox's Frame's item pages as its sitemap has them, Overframe's own search, never fetched", () => {
  assert.equal(slugOf("Soma Prime"), "soma-prime");
  assert.equal(slugOf("Kuva Nukor"), "kuva-nukor");
  assert.equal(noxUrl("Soma Prime", "primary"), "https://noxsframe.com/primary-weapons/soma-prime");
  assert.equal(noxUrl("Saryn Prime", "warframe"), "https://noxsframe.com/warframes/saryn-prime");
  assert.equal(noxUrl("Voidrig", "necramech"), "https://noxsframe.com/necramechs/voidrig");
  assert.equal(noxUrl("Imperator Vandal", "archgun"), "https://noxsframe.com/arch-guns/imperator-vandal");
  assert.equal(noxUrl("Catchmoon", "secondary", true), "https://noxsframe.com/builds");
  assert.equal(noxUrl("Exalted Blade", "exalted"), "https://noxsframe.com/builds");
  // Overframe: a plain link to overframe.gg itself.
  assert.equal(overframeUrl("Soma Prime"), "https://overframe.gg/search/?q=Soma%20Prime");
  assert.equal(new URL(overframeUrl("Soma Prime")).hostname, "overframe.gg");
});

test("the whisper: the cheapest seller in game at the rank, in warframe.market's words", () => {
  const order = (name: string, platinum: number, x: Partial<BookOrder> = {}): BookOrder => ({ id: name, type: "sell", platinum, quantity: 1, rank: 0, subtype: null, visible: true, user: { id: name, ingameName: name, status: "ingame", platform: null, crossplay: null }, ...x });
  const book = [order("Away", 5, { user: { id: "Away", ingameName: "Away", status: "offline", platform: null, crossplay: null } }), order("Maxed", 6, { rank: 10 }), order("Second", 12), order("First", 9), order("Buyer", 30, { type: "buy" })];
  const s = cheapestSeller(book, "Serration", 0, null);
  assert.deepEqual(s, { name: "First", platinum: 9, sellers: 2, whisper: '/w First Hi! I want to buy: "Serration (rank 0)" for 9 platinum. (warframe.market) (MyOrbiter)' });
  assert.equal(cheapestSeller([order("Away", 5, { user: { id: "Away", ingameName: "Away", status: "online", platform: null, crossplay: null } })], "Serration", 0, null), null);
  // A relic: its refinement before the name, as the site writes it.
  const relic = cheapestSeller([order("R", 4, { rank: null, subtype: "radiant" })], "Axi A1 Relic", null, null, "radiant");
  assert.equal(relic?.whisper, '/w R Hi! I want to buy: "radiant Axi A1 Relic" for 4 platinum. (warframe.market) (MyOrbiter)');
});

test("a name picked for an unmatched one goes in the slot its kind takes, never twice, never past the slots", () => {
  const c = (path: string) => CAT.get(path);
  const b = build({ item: P.rhino, kind: "warframe", mods: [{ path: P.vitality }, null], arcanes: [] });
  const one = placeIn(b, P.intensify, c(P.intensify));
  assert.equal(one.why, null);
  assert.equal(one.slot, "mod");
  assert.deepEqual(one.build.mods, [{ path: P.vitality }, { path: P.intensify }]);
  assert.deepEqual(placeIn(one.build, P.streamline, c(P.streamline)).build.mods.length, 3);
  const again = placeIn(one.build, P.intensify, c(P.intensify));
  assert.equal(again.build, one.build, "already in");
  assert.match(again.why ?? "", /in the build already/);
  const arc = placeIn(placeIn(b, P.energize, c(P.energize)).build, P.grace, c(P.grace));
  assert.deepEqual(arc.build.arcanes, [{ path: P.energize }, { path: P.grace }]);
  const third = placeIn(arc.build, P.moltAugmented, c(P.moltAugmented));
  assert.equal(third.build, arc.build, "two arcane slots on a warframe");
  assert.match(third.why ?? "", /2 arcane slots are taken/);
  const full = build({ item: P.rhino, kind: "warframe", mods: Array.from({ length: 8 }, (_, i) => ({ path: `/m${i}` })) });
  const none = placeIn(full, P.intensify, c(P.intensify));
  assert.equal(none.build, full);
  assert.equal(none.slot, null);
  assert.match(none.why ?? "", /8 mod slots are taken/);
});

test("a picked aura goes in the aura slot and adds capacity; a second aura, or one already placed, doesn't go in", () => {
  const rhino = CAT.get(P.rhino)!;
  const b = build({ item: P.rhino, kind: "warframe", mods: [{ path: P.vitality }, { path: P.intensify }, null, null, null, null, null, null], arcanes: [] });
  const r = placeIn(b, P.corrosiveProjection, CAT.get(P.corrosiveProjection));
  assert.equal(r.slot, "aura");
  assert.deepEqual(r.build.aura, { path: P.corrosiveProjection });
  assert.deepEqual(r.build.mods, b.mods, "no mod slot taken");
  // Counted as the game counts an aura: capacity it adds, not drain.
  const before = tierOf(b, rhino, CAT, "warframe");
  const after = tierOf(r.build, rhino, CAT, "warframe");
  assert.ok(after.capacity > before.capacity, `${after.capacity} > ${before.capacity}`);
  assert.equal(after.drain, before.drain);
  const second = placeIn(r.build, P.steelCharge, CAT.get(P.steelCharge));
  assert.equal(second.build, r.build);
  assert.match(second.why ?? "", /aura slot is taken/);
  assert.match(placeIn(r.build, P.corrosiveProjection, CAT.get(P.corrosiveProjection)).why ?? "", /in the build already/);
  // A weapon has no aura slot.
  const gun = build({ item: P.braton, kind: "primary", mods: [], arcanes: [] });
  assert.match(placeIn(gun, P.steelCharge, CAT.get(P.steelCharge)).why ?? "", /no aura slot/);
  // A stance goes in the stance slot; a mod picked for an "Exilus:" line in the exilus slot.
  const nikana = build({ item: P.nikana, kind: "melee", mods: [], arcanes: [] });
  const st = placeIn(nikana, P.crimsonDervish, CAT.get(P.crimsonDervish));
  assert.equal(st.slot, "stance");
  assert.deepEqual(st.build.stance, { path: P.crimsonDervish });
  const ex = placeIn(b, P.adaptation, CAT.get(P.adaptation), "exilus");
  assert.equal(ex.slot, "exilus");
  assert.deepEqual(ex.build.exilus, { path: P.adaptation });
});

test("shard slots: a build's own shards, else MyOrbiter's suggestion's, always five on a warframe", () => {
  const pick = (colour: "crimson" | "amber", owned: boolean | null, fuse?: string) => ({ name: `Tauforged ${colour}`, owned, reason: "why", tier: "high" as const, source: "wiki", colour, tauforged: true, stat: colour === "crimson" ? "Ability Strength" : "Casting Speed", ...(fuse ? { fuse } : {}) });
  const loadout = { shards: [pick("crimson", false, "fuse 3 for 1"), pick("crimson", false), pick("amber", true)] };
  const empty = shardSlots({ kind: "warframe", shards: [] }, loadout);
  assert.equal(empty.length, 5);
  assert.deepEqual(empty[0], { colour: "crimson", tauforged: true, stat: "Ability Strength", owned: false, reason: "why", fuse: "fuse 3 for 1" });
  assert.equal(empty[2]?.owned, true);
  assert.equal(empty[3], null);
  // Its own shards win, plain ones kept plain.
  const own = shardSlots({ kind: "warframe", shards: [{ colour: "azure", tauforged: false, stat: "Armor" }] }, loadout);
  assert.deepEqual(own[0], { colour: "azure", tauforged: false, stat: "Armor", owned: null });
  assert.equal(own[1], null);
  assert.deepEqual(shardSlots({ kind: "primary", shards: [] }, null), []);
});

test("the Helminth: the build's own, else the suggestion's", () => {
  const h = { name: "Nourish", ability: "Nourish", replaces: "Molt", owned: null, reason: "energy", tier: "high" as const, source: "x" };
  assert.deepEqual(helminthShow({}, { helminth: h }), { ability: "Nourish", replaces: "Molt", reason: "energy", owned: null });
  assert.deepEqual(helminthShow({ helminth: { ability: "Roar", replaces: "Spores" } }, { helminth: h }), { ability: "Roar", replaces: "Spores", reason: null, owned: null });
  assert.equal(helminthShow({}, null), null);
});

test("With it: the loadout as short lines, arcanes already slotted left out", () => {
  const p = (name: string, owned: boolean | null, path?: string) => ({ name, path, owned, reason: "r", tier: "high" as const, source: "s" });
  const lines = withItLines({
    shards: [],
    helminth: null,
    weapons: [p("Grimoire", false), { ...p("Vome Invocation", true), on: "Grimoire" }],
    arcanes: [p("Molt Augmented", true, "/a/molt"), p("Molt Efficiency", true, "/a/eff")],
    companion: [p("Nautilus Prime", false)],
    focus: p("Zenurik", null),
    note: "n",
    element: { element: "corrosive", ability: "Spores", colour: "emerald", stat: "Ability Damage on Corrosion-affected enemies", source: "the catalog's ability text" },
    primer: [p("Helminth Charger", false)],
    sets: [{ name: "Mecha", pieces: [{ name: "Mecha Empowered", slotKind: "warframe", aura: true, owned: true }, { name: "Mecha Pulse", slotKind: "warframe", owned: false, replaces: "Vitality" }], bonus: "b", reason: "r", cost: "the aura slot, 1 Warframe slot; on the frame, x.", tier: "high", source: "s", companion: { name: "Sunika Kubrow", path: "/k", owned: false } }],
  }, ["/a/molt"]);
  assert.deepEqual(lines.map((l) => l.key), ["element", "companion", "primer", "support", "arcanes", "focus", "set"]);
  assert.equal(lines[0].text, "Corrosive, from Spores");
  assert.equal(lines[0].colour, "emerald");
  assert.deepEqual(lines[4].picks.map((x) => x.name), ["Molt Efficiency"]);
  const set = lines[6];
  assert.equal(set.label, "Mecha set");
  assert.equal(set.text, "the aura slot, 1 Warframe slot");
  assert.deepEqual(set.picks.map((x) => [x.name, x.owned, x.on]), [["Mecha Empowered", true, "aura"], ["Mecha Pulse", false, "frame"], ["Sunika Kubrow", false, "companion"]]);
  assert.match(set.picks[1].reason, /instead of Vitality/);
  assert.deepEqual(withItLines(null), []);
});

test("riven stats as players write them", () => {
  assert.equal(rivenShort({ slug: "critical_chance", stat: "Critical Chance" }), "CC");
  assert.equal(rivenShort({ slug: "fire_rate_/_attack_speed", stat: "Fire Rate / Attack Speed" }), "FR");
  assert.equal(rivenShort({ slug: "fire_rate_/_attack_speed", stat: "Fire Rate / Attack Speed" }, true), "AS");
  assert.equal(rivenShort({ slug: "something_new", stat: "Something New" }), "Something New");
});

test("tierOf drives the tabs: a real build lands in the tier it needs", () => {
  const rhino = CAT.get(P.rhino)!;
  const light = build({ item: P.rhino, kind: "warframe", mods: [{ path: P.vitality, rank: 3 }] });
  const r = arrange([light], [], {}, (b) => tierOf(b, rhino, CAT));
  assert.equal(r.low.length, 1);
});

test("tags: the ones on an item's builds, the builds carrying every one picked, typed tags cleaned", async () => {
  const { tagsIn, withTags, parseTags } = await import("../src/lib/core/buildsPage");
  const { sanitizeBuild } = await import("../src/lib/core/builds");
  const { byFamily, familyOfTag } = await import("../src/lib/ui/builds/tags");
  const rows = [{ build: build({ tags: ["Steel Path", "DPS"] }) }, { build: build({ tags: ["DPS", "Nuke"] }) }, { build: build() }];
  assert.deepEqual(tagsIn(rows.map((r) => r.build)), ["Steel Path", "DPS", "Nuke"]);
  assert.equal(withTags(rows, []).length, 3);
  assert.equal(withTags(rows, ["dps"]).length, 2);
  assert.equal(withTags(rows, ["DPS", "Steel Path"]).length, 1);
  assert.deepEqual(parseTags(" Steel  Path, support;steel path\nNuke,, "), ["Steel Path", "support", "Nuke"]);
  // Saved tags are kept clean: strings only, trimmed, each once.
  assert.deepEqual(sanitizeBuild({ item: "/x", kind: "primary", tags: ["DPS", " DPS ", 3, "", "Solo"] })?.tags, ["DPS", "Solo"]);
  assert.equal(sanitizeBuild({ item: "/x", kind: "primary", tags: "DPS" })?.tags, undefined);
  // Families group the chips; an unknown tag is Other.
  assert.equal(familyOfTag("steel path"), "Content");
  assert.equal(familyOfTag("Speedrun"), "Other");
  assert.deepEqual(byFamily(["Nuke", "DPS", "Overguard", "Steel Path"]).map((g) => [g.family, g.tags]), [["Role", ["DPS"]], ["Content", ["Steel Path"]], ["Survivability", ["Overguard"]], ["Other", ["Nuke"]]]);
});

test("an Overframe build is a link only: never its contents", async () => {
  const { isOverframe, linkOnly, onOverframe } = await import("../src/lib/core/buildsPage");
  assert.ok(onOverframe("https://overframe.gg/build/482503/soma-prime/x/"));
  assert.ok(onOverframe("https://www.overframe.gg/build/1"));
  assert.ok(!onOverframe("https://notoverframe.gg/build/1"));
  assert.ok(!onOverframe("not a url"));
  const b = build({ title: "General use", author: "Someone", source: { url: "https://overframe.gg/build/1/soma-prime/x/", site: "Overframe" }, mods: [{ path: P.serration }], arcanes: [{ path: P.merciless }], shards: [{ colour: "azure", tauforged: true }], exilus: { path: P.vigilante }, forma: 4, note: "copied", tags: ["DPS"] });
  assert.ok(isOverframe(b));
  assert.ok(!isOverframe(build({ source: { url: "https://noxsframe.com/builds/x", site: "Nox's Frame" } })));
  assert.ok(!isOverframe(build({ source: "pasted" })));
  const l = linkOnly(b);
  assert.deepEqual([l.mods, l.arcanes, l.shards, l.exilus, l.forma, l.note], [[], [], [], undefined, undefined, undefined]);
  assert.deepEqual([l.title, l.author, l.tags, l.source], [b.title, b.author, b.tags, b.source]);
});

test("Nox's Frame's list in words: days, card dates, a stale copy, the saved build from a page", async () => {
  const { dayOf, listedAt, copyLine, savedFrom } = await import("../src/lib/core/buildsPage");
  assert.equal(dayOf(Date.parse("2026-11-03T23:30:00Z")), "3 Nov 2026");
  assert.equal(listedAt("2026-11-01"), Date.parse("2026-11-01T00:00:00Z"));
  assert.equal(listedAt("Nov 1"), null);
  assert.equal(listedAt(null), null);
  assert.equal(copyLine({ stale: false, fetchedAt: NOW }), null);
  assert.equal(copyLine({ stale: true, fetchedAt: Date.parse("2026-10-27T10:00:00Z") }), "Showing a copy from 27 Oct 2026");
  assert.equal(copyLine({ stale: true, error: "Error: timed out", fetchedAt: Date.parse("2026-10-27T10:00:00Z") }), "Showing a copy from 27 Oct 2026: couldn't read Nox's Frame again (timed out)");
  // A page it could no longer read is said as that, not as no answer.
  assert.equal(
    copyLine({ stale: true, error: "the page didn't look like a list of builds; Nox's Frame may have changed it", fetchedAt: Date.parse("2026-10-27T10:00:00Z") }),
    "Showing a copy from 27 Oct 2026: couldn't read Nox's Frame again (the page didn't look like a list of builds; Nox's Frame may have changed it)",
  );
  const url = "https://noxsframe.com/builds/abc-x";
  const kept = build({ source: { url, site: "Nox's Frame" } });
  assert.equal(savedFrom([build(), kept], url), kept);
  assert.equal(savedFrom([build()], url), undefined);
});

test("Nox's Frame's kept list over an empty page: the copy line names the day its builds were read", async () => {
  const { copyLine } = await import("../src/lib/core/buildsPage");
  // The answer the Rust side gives on the open that checked and on every open within the week
  // after: `fetchedAt` is the kept list's read time (`readAt`), never the check's.
  const readAt = Date.parse("2026-10-27T10:00:00Z");
  assert.equal(
    copyLine({ stale: true, error: "the page listed no builds when last read", fetchedAt: readAt }),
    "Showing a copy from 27 Oct 2026: couldn't read Nox's Frame again (the page listed no builds when last read)",
  );
  // The words are the Rust side's own.
  assert.match(readFileSync(new URL("../src-tauri/src/noxsframe.rs", import.meta.url), "utf8"), /EMPTIED_LIST: &str = "the page listed no builds when last read"/);
});

test("where to start: your most built gear, two of a kind at most", () => {
  const it = (name: string, kind: BuildableItem["kind"], owned = true, modular = false): BuildableItem => ({ unique: `/${name}`, name, kind, label: kind, owned, modular });
  const items = [it("Ash", "warframe"), it("Saryn Prime", "warframe"), it("Rhino", "warframe"), it("Soma Prime", "primary"), it("Braton", "primary", false), it("Catchmoon", "secondary", true, true), it("Lex", "secondary"), it("Voidrig", "necramech")];
  const forma: Record<string, number> = { "/Saryn Prime": 6, "/Soma Prime": 4, "/Rhino": 1 };
  assert.deepEqual(startingItems(items, (u) => forma[u] ?? 0).map((x) => x.name), ["Saryn Prime", "Soma Prime", "Rhino", "Lex"]);
  assert.deepEqual(startingItems(items, () => 0, 3).map((x) => x.name), ["Ash", "Rhino", "Soma Prime"]);
});

test("a copy of the live suggestion is known by its id, or by the same mods for the same item and tier", () => {
  const mod = (path: string, rank = 3) => ({ path, rank });
  const live = build({ id: "orbiter-high-x", source: "orbiter", madeFor: "high", mods: [mod("/a"), mod("/b"), null], arcanes: [] });
  assert.ok(copyOfSuggestion(build({ ...live, id: "b-1", mods: [mod("/a"), null, mod("/b")] }), live), "empty slots aside");
  // Saved under its id (as saving did before): a copy only while its mods still match.
  assert.ok(copyOfSuggestion(build({ ...live }), live), "same id, same mods");
  const stale = build({ id: "orbiter-high-x", source: "orbiter", madeFor: "high", mods: [mod("/a")] });
  assert.ok(!copyOfSuggestion(stale, live), "same id, the live one has moved on");
  const r = arrange([stale], [], { high: live }, () => ({ tier: "high" }) as TierResult);
  assert.equal(r.high.find((x) => !x.saved)?.copy, undefined, "the live card isn't marked saved, and keeps its Save");
  assert.equal(r.high.length, 2, "both show");
  assert.ok(!copyOfSuggestion(build({ ...live, id: "b-2", mods: [mod("/a"), mod("/b", 5)] }), live), "another rank");
  assert.ok(!copyOfSuggestion(build({ ...live, id: "b-3", madeFor: "medium" }), live), "another tier");
  assert.ok(!copyOfSuggestion(build({ ...live, id: "b-4", source: "pasted" }), live), "a pasted build");
});

test("the tier a copy stands at: shards or Umbra Forma, then a Catalyst, Reactor, Exilus or Forma", () => {
  assert.equal(copyTier(null), null);
  assert.equal(copyTier({ f: 0 }), "low");
  assert.equal(copyTier({ f: 2 }), "medium", "the Exilus slot");
  assert.equal(copyTier({ f: 0, p: 2 }), "medium", "Forma without a Catalyst");
  assert.equal(copyTier({ f: 1, p: 3 }), "medium", "a Catalyst and Forma is not Veteran by itself");
  assert.equal(copyTier({ f: 1, shards: [{}] }), "high");
  assert.equal(copyTier({ f: 0, pol: [[0, "AP_UMBRA"]] }), "high");
});

test("the count the age filter hides is of a site's builds only: a saved one is never hidden, pasted or from a site", () => {
  const old = NOW - 3 * 365 * DAY;
  const site = build({ id: "nox-1", source: { url: "https://x/1", site: "Nox's Frame" }, updatedAt: old });
  const saved = [build({ id: "nox-1", source: site.source, updatedAt: old }), build({ id: "p", importedAt: old })];
  assert.equal(hiddenByAge(saved, [site, build({ id: "nox-2", source: site.source, updatedAt: old })], 730, NOW), 1);
  assert.equal(hiddenByAge(saved, [], 730, NOW), 0, "only saved ones: nothing is hidden");
  assert.equal(hiddenByAge([], [site], 0, NOW), 0, "no age limit");
});

test("Nox's Frame's list never hides or counts a build saved for the item, and agrees with the tab's count", () => {
  const card = (n: number, date: string, opened: boolean) => ({ url: `https://x/${n}`, date, votes: 10 - n, opened });
  const aged = card(1, "2020-01-05", true), other = card(2, "2020-01-05", false), recent = card(3, new Date(NOW - 9 * DAY).toISOString().slice(0, 10), false);
  const saved = build({ id: "nox-1", source: { url: aged.url, site: "Nox's Frame" }, updatedAt: NOW - 3 * 365 * DAY });
  const rows = (cards: (typeof aged)[], mine: Build[], showOld = false, age = 730) => noxRows(cards, mine, saved.item, age, NOW, showOld);
  assert.deepEqual(rows([aged], [saved]), { shown: [aged], old: 0, hidden: 0 });
  assert.equal(hiddenByAge([saved], [saved], 730, NOW), 0, "the page's own count: nothing hidden either");
  assert.deepEqual(rows([{ ...aged, opened: false }], [saved]).hidden, 0, "saved, its kept page gone");
  assert.deepEqual(rows([aged, other, recent], [saved]), { shown: [recent, aged], old: 1, hidden: 1 });
  assert.deepEqual(rows([aged, other, recent], [saved], true).shown, [recent, aged, other]);
  // Not saved: hidden; opened, it is the page that counts it. Saved for another item is not this one's.
  assert.deepEqual(rows([aged], []), { shown: [], old: 1, hidden: 0 });
  assert.deepEqual(rows([aged], [{ ...saved, item: "/Lotus/Other" }]), { shown: [], old: 1, hidden: 0 });
  assert.deepEqual(rows([other], [], false, 0), { shown: [other], old: 0, hidden: 0 }, "no age limit");
  assert.match(readFileSync(new URL("../src/lib/ui/builds/NoxList.svelte", import.meta.url), "utf8"), /noxRows\(/);
});

test("a site's build changed in place becomes the player's own, based on the site's, in its place", () => {
  const b = build({ id: "nox-abc-warframe", source: { url: "https://noxsframe.com/builds/abc", site: "Nox's Frame" }, author: "ExamplePlayer", votes: 12, updatedAt: NOW - DAY });
  const e = editedInPlace(b, true, NOW);
  assert.notEqual(e.id, b.id, "a new id: it no longer stands in for the site's build");
  assert.equal(e.source, "mine");
  assert.deepEqual(e.basedOn, { url: "https://noxsframe.com/builds/abc", site: "Nox's Frame", author: "ExamplePlayer" });
  assert.equal(e.author, undefined);
  assert.equal(e.votes, undefined);
  assert.equal(e.updatedAt, undefined);
  assert.equal(basedOnLine(e), "based on ExamplePlayer's build on Nox's Frame");
  assert.equal(basedOnLine(editedInPlace({ ...b, author: undefined }, true, NOW)), "based on a build on Nox's Frame");
  assert.equal(basedOnLine(b), null);
  assert.equal(editedInPlace(b, false), b, "unchanged: as it was");
  const mine = build({ source: "mine" });
  assert.equal(editedInPlace(mine, true), mine);
  // Saved where the site's stood, which goes.
  const other = build({ id: "p" });
  const list = replaceBuild([other, b, build({ id: "q" })], b.id, e);
  assert.deepEqual(list.map((x) => x.id), ["p", e.id, "q"]);
  assert.deepEqual(replaceBuild([other], "gone", e).map((x) => x.id), [e.id, "p"], "the old one gone already: saved as new");
  assert.deepEqual(replaceBuild([other, b], b.id, { ...b, note: "x" }).map((x) => x.note ?? null), [null, "x"], "same id: in place");
});

test("basedOn: an old saved build loads and saves unchanged, a new one keeps it, junk is dropped", () => {
  // A build as saved before the field existed, keys in the order sanitizeBuild wrote them then:
  // through load and save, the same JSON.
  const old = { id: "nox-abc-warframe", item: P.braton, kind: "primary", mods: [{ path: P.serration, rank: 10 }, null], arcanes: [], shards: [], source: { url: "https://noxsframe.com/builds/abc", site: "Nox's Frame" }, importedAt: NOW, title: "Example build", author: "ExamplePlayer", votes: 3, updatedAt: NOW - DAY, favourite: true, tags: ["Steel Path"], note: "A note" };
  const file = JSON.stringify([old]);
  const loaded = sanitizeBuilds(JSON.parse(file));
  assert.equal("basedOn" in loaded[0], false);
  assert.equal(JSON.stringify(loaded), file, "byte for byte, keys in the same order");
  assert.equal(JSON.stringify(sanitizeBuilds(JSON.parse(JSON.stringify(loaded)))), file);
  // A build with the field: it survives load and save, byte for byte once saved.
  const made = editedInPlace(loaded[0], true, NOW);
  assert.ok(made.basedOn);
  const saved = JSON.stringify(sanitizeBuilds([made]));
  assert.deepEqual(JSON.parse(saved), [made]);
  assert.equal(JSON.stringify(sanitizeBuilds(JSON.parse(saved))), saved);
  assert.equal(JSON.stringify(sanitizeBuilds(JSON.parse(JSON.stringify(sanitizeBuilds(JSON.parse(saved)))))), saved);
  // Junk is dropped, the rest of the build kept.
  for (const junk of [null, "https://x", { url: "javascript:alert(1)", site: "x" }, { url: "ftp://x.example/b" }, { url: "https://" }, { url: 5 }, { site: "Nox's Frame" }]) {
    const r = sanitizeBuilds([{ ...made, basedOn: junk }]);
    assert.equal(r.length, 1);
    assert.equal(r[0].basedOn, undefined, JSON.stringify(junk));
  }
  const odd = sanitizeBuilds([{ ...made, basedOn: { url: "https://noxsframe.com/builds/abc", site: 7, author: { x: 1 }, extra: "y" } }])[0].basedOn;
  assert.deepEqual(odd, { url: "https://noxsframe.com/builds/abc", site: "noxsframe.com" }, "a site name not given: the host; unknown fields dropped");
});

test("a site's build edited in place, or copied, keeps its credit after a restart, whatever its link", () => {
  // Links a build's source takes (sourceOf): http as well as https, cut to 500 characters.
  const links = ["https://noxsframe.com/builds/abc", "http://example.com/build/1", "https://example.com/" + "a".repeat(600)];
  const reload = (b: Build) => sanitizeBuilds(JSON.parse(JSON.stringify([b])))[0];
  for (const url of links) {
    const at = url.slice(0, 40);
    // Pasted with its link and author (as the paste dialog keeps it in the session), then saved and reloaded.
    const pasted = build({ source: { url, site: "Example" }, author: "ExamplePlayer" });
    for (const b of [pasted, reload(pasted)]) {
      // Edited in place, saved, reloaded.
      const back = reload(editedInPlace(b, true, NOW));
      assert.ok(back.basedOn, at);
      assert.equal(back.basedOn.author, "ExamplePlayer", at);
      assert.equal(back.basedOn.url, url.slice(0, 500), at);
      assert.equal(basedOnLine(back), "based on ExamplePlayer's build on Example", at);
      assert.deepEqual(reload(back), back, at);
      // "Edit a copy": the same basis (the editor's copy takes basisFrom and drops the author).
      assert.deepEqual(basisFrom(b), back.basedOn, at);
      const { author: _a, ...rest } = b;
      const copy = reload({ ...rest, id: "copy", source: "mine", basedOn: basisFrom(b)! });
      assert.deepEqual(copy.basedOn, back.basedOn, at);
      assert.equal(copy.author, undefined, at);
    }
  }
  // A copy of a build already based on one keeps that one; a pasted or MyOrbiter build has none.
  const mine = build({ source: "mine", basedOn: { url: "https://noxsframe.com/builds/abc", site: "Nox's Frame" } });
  assert.deepEqual(basisFrom(mine), mine.basedOn);
  assert.equal(basisFrom(build({ source: "pasted" })), null);
  assert.equal(basisFrom(build({ source: "orbiter" })), null);
});

test("the editor: a name in one slot only, and a Helminth line whole or not at all", () => {
  const slots = [{ key: "aura", label: "Aura", path: "/aura" }, { key: "m0", label: "Mod 1", path: "/a" }, { key: "m1", label: "Mod 2", path: null }];
  assert.equal(heldElsewhere(slots, "m1", "/a"), "Mod 1");
  assert.equal(heldElsewhere(slots, "m0", "/a"), null, "its own slot");
  assert.equal(heldElsewhere(slots, "m1", "/b"), null);
  assert.deepEqual(helminthFrom(" Roar ", "Sleight Of Hand"), { helminth: { ability: "Roar", replaces: "Sleight Of Hand" }, problem: null });
  assert.equal(helminthFrom("Roar", " ").helminth, null);
  assert.match(helminthFrom("Roar", "").problem ?? "", /replaces/);
  assert.deepEqual(helminthFrom("", "Prism"), { helminth: null, problem: null });
});
