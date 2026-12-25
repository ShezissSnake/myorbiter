// An item with saved builds opens on them (core/buildsPage.ts's opensOn, used by Builds.svelte's
// choose), and names read as they are typed (core/builds/match.ts).
import "./wikiFiles";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { opensOn, toFix, wrongName, leftOut, takesWords } from "../src/lib/core/buildsPage";
import { checkTyped, nameIndex, nameMatches, slotNames, type Build } from "../src/lib/core/builds";
import { recipeItems } from "../src/lib/core/recipes";
import type { Bundle, CatalogItem } from "../src/lib/core/types";

const demo = JSON.parse(readFileSync(new URL("../demo/dev-bundle.json", import.meta.url), "utf8")) as Bundle;
const rhino = demo.catalog.find((c) => c.name === "Rhino Prime" && c.category === "Warframes")!;
const NOW = Date.UTC(2026, 11, 1);
const DAY = 86_400_000;
const b = (id: string, extra: Partial<Build> = {}): Build => ({ id, item: rhino.uniqueName, kind: "warframe", mods: [], arcanes: [], shards: [], source: "mine", importedAt: NOW - DAY, ...extra }) as Build;
const on = (list: Build[], item: CatalogItem = rhino) => opensOn(list, item);

test("the page opens on a favourite, else the newest saved build, else on none", () => {
  assert.equal(on([]), null);
  assert.equal(on([b("other", { item: "/Lotus/Powersuits/Volt/Volt" })]), null, "another item's isn't its");
  assert.equal(on([b("old", { importedAt: NOW - 9 * DAY }), b("new")])?.build.id, "new");
  assert.equal(on([b("star", { importedAt: NOW - 9 * DAY, favourite: true }), b("new")])?.build.id, "star");
});

test("never on an Overframe link, which the page doesn't show; a saved build is never too old, pasted or from a site", () => {
  const link = b("link", { source: { url: "https://overframe.gg/build/1/", site: "Overframe" } });
  const aged = b("aged", { source: "pasted", importedAt: NOW - 800 * DAY });
  const nox = b("nox", { source: { url: "https://noxsframe.com/b/1", site: "Nox's Frame" }, updatedAt: NOW - 900 * DAY });
  assert.equal(on([link]), null);
  assert.equal(on([link, aged])?.build.id, "aged");
  assert.equal(on([link, nox])?.build.id, "nox");
  assert.equal(on([b("mine", { importedAt: NOW - 800 * DAY })])?.build.id, "mine", "the player's own is never too old");
});

test("a kitgun chamber opens on the kind its build is made as", () => {
  const kitgun = recipeItems().find((x) => x.family === "kitgun")!;
  const chamber = { uniqueName: kitgun.unique, name: kitgun.name, category: "Misc", type: "Kitgun Component", productCategory: "Pistols" } as CatalogItem;
  assert.equal(on([b("p", { item: chamber.uniqueName, kind: "primary" })], chamber)?.kind, "primary");
  assert.equal(on([b("s", { item: chamber.uniqueName, kind: "secondary" })], chamber)?.kind, "secondary");
});

test("the page uses it when an item is picked, and marks the saved ones", () => {
  const page = readFileSync(new URL("../src/lib/tabs/Builds.svelte", import.meta.url), "utf8");
  const choose = page.slice(page.indexOf("  function choose("), page.indexOf("  // A link may ask for an item"));
  assert.match(choose, /opensOn\(/);
  assert.match(choose, /sel = own \? own\.build\.id : `live:/);
  // Its tab says whose it is (buildTabs, tests/buildsTabs.test.ts).
  assert.match(page, /class:own=\{t\.by === "yours"\}>\{t\.by\}</);
  assert.match(readFileSync(new URL("../src/lib/ui/builds/BuildCard.svelte", import.meta.url), "utf8"), /\{#if shown\.saved && b\.source !== "mine"\}<span class="tag good"[^>]*>Yours</);
});

const idx = nameIndex(demo.catalog);
const names = slotNames(idx, rhino, "warframe", true);
const typed = (t: string, slot: keyof typeof names = "mod") => checkTyped(t, names[slot], idx, rhino, "warframe", slot);

test("a name typed in part is read by the start of its words", () => {
  assert.deepEqual(nameMatches("prime fl", names.mod, idx), ["Primed Flow"]);
  assert.deepEqual(nameMatches("energi", names.arcane, idx), ["Arcane Energize"]);
  assert.equal(nameMatches("flow", names.mod, idx)[0], "Flow", "the whole name first");
  assert.deepEqual(nameMatches("???", names.mod, idx), []);
  assert.equal(nameMatches("", names.aura, idx).length, names.aura.length);
});

test("part of a name isn't wrong, a whole one is a match, and one that fits nothing is wrong", () => {
  assert.equal(typed("stretc").is, "partial");
  assert.equal(typed("stretch").is, "match");
  assert.equal(typed("prime flow").is, "match", "a spelling the paste knows");
  assert.equal(typed("blorp").is, "wrong");
  assert.equal(typed("Serration").is, "wrong", "a rifle mod");
  assert.equal(typed("Steel Charge").is, "wrong", "an aura in a mod slot");
  assert.equal(typed("Steel Charge", "aura").is, "match");
});

test("what each name typed can be is a name the slot takes", () => {
  for (const slot of ["aura", "mod", "exilus", "arcane"] as const) {
    for (const n of names[slot]) assert.equal(typed(n, slot).is, "match", `${slot}: ${n}`);
  }
});

test("what is left to fix is named by its slot", () => {
  assert.equal(toFix(["Slot 3"]), "Slot 3");
  assert.equal(toFix(["Slot 3", "Exilus"]), "Slot 3 and Exilus");
  assert.equal(toFix(["Slot 3", "Slot 4", "Exilus", "Arcane 1"]), "Slot 3, Slot 4 and 2 more");
  assert.equal(wrongName({ text: "Blorp", reason: "unknown" }, "Rhino"), "“Blorp” wasn't found");
  assert.equal(wrongName({ text: "Vitality", reason: "wrong-slot", why: "already in Slot 1" }, "Rhino"), "“Vitality” is already in Slot 1");
});

test("the names left out are by the preview's slot, and Forma is said with its Umbra ones", () => {
  const s = (key: string, role: "mod" | "arcane" | "exilus", text: string, path: string | null = null) => ({ key, role, text, path });
  assert.deepEqual(leftOut([s("m0", "mod", "Blorp"), s("m1", "mod", "Flow", "/x"), s("exilus", "exilus", " "), s("a1", "arcane", "Nope")], null), { slots: { "1": "Blorp" }, arcanes: ["Nope"], helminth: null });
  assert.deepEqual(takesWords("warframe", { catalyst: true, forma: 3, umbraForma: 1 }), ["with a Reactor", "3 Forma (1 Umbra)"]);
  assert.deepEqual(takesWords("primary", { catalyst: false, forma: 0, umbraForma: 0 }), ["No Forma"]);
});
