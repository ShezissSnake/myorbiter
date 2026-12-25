// An item's builds as tabs (core/buildsPage.ts): the player's own first, then MyOrbiter's suggestion
// for each tier, then the ones opened from a site; what each tab says of its build; which one is
// open; and that a long list of saved builds doesn't push the build down the page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildStatus, buildTabs, buildTitle, fewTabs, openTab, SITES_TAB, sitesWord, tabStatus, type BuildTab, type Shown } from "../src/lib/core/buildsPage";
import type { Build, Tier, TierResult } from "../src/lib/core/builds";

const NOX = { url: "https://noxsframe.com/b/1", site: "Nox's Frame" };
const b = (id: string, x: Partial<Build> = {}): Build => ({ id, item: "/x", kind: "primary", mods: [], arcanes: [], shards: [], source: "mine", importedAt: 0, ...x }) as Build;
const s = (build: Build, tier: Tier, saved: boolean, place: Shown["place"] = "saved"): Shown => ({ build, tier: { tier } as TierResult, place, saved });
const none = { low: [], medium: [], high: [] };
const keys = (t: readonly BuildTab[]) => t.map((x) => x.key);
const n = (x: Partial<Parameters<typeof tabStatus>[0]>) => ({ of: 8, todo: 0, get: 0, build: 0, rank: 0, unchecked: 0, ...x });

test("the player's builds come first whatever their tier, then the suggestions by tier, then a site's by votes", () => {
  const star = b("star", { favourite: true, title: "Star" }), fresh = b("fresh", { title: "Fresh" }), old = b("old");
  const by = {
    low: [s(old, "low", true), s(b("o", { source: "orbiter" }), "low", false, "orbiter")],
    medium: [s(b("few", { source: NOX, votes: 2, title: "Few" }), "medium", false, "site"), s(b("o2", { source: "orbiter" }), "medium", false, "orbiter")],
    high: [s(star, "high", true, "favourite"), s(fresh, "high", true), s(b("many", { source: NOX, votes: 90, title: "Many" }), "high", false, "site"), s(b("fresh", { source: "orbiter" }), "high", false, "orbiter")],
  };
  const tabs = buildTabs(by, [star, fresh, old]);
  assert.deepEqual(keys(tabs), ["star", "fresh", "old", "live:low", "live:medium", "live:high", "many", "few"]);
  assert.deepEqual(tabs.map((t) => t.name), ["Star", "Fresh", "Your build", "New player", "Intermediate", "Veteran", "Many", "Few"]);
  assert.deepEqual(tabs.map((t) => t.by), ["yours", "yours", "yours", "suggested", "suggested", "suggested", "Nox's Frame", "Nox's Frame"]);
});

test("a live suggestion keeps its tab when its variant, and so its id, changes", () => {
  const live = (id: string) => buildTabs({ ...none, high: [s(b(id, { source: "orbiter" }), "high", false, "orbiter")] }, []);
  assert.equal(openTab(live("steel-path"), "live:high"), "live:high");
  assert.equal(openTab(live("star-chart"), "live:high"), "live:high");
});

test("a build taken away leaves the first tab open, and with no build the other sites' one", () => {
  const tabs = buildTabs({ ...none, low: [s(b("a"), "low", true), s(b("c"), "low", true)] }, [b("a"), b("c")]);
  assert.equal(openTab(tabs, "c"), "c");
  assert.equal(openTab(tabs, "gone"), "a");
  assert.equal(openTab(tabs, null), "a");
  assert.equal(openTab(tabs, SITES_TAB), SITES_TAB);
  assert.equal(openTab([], "gone"), SITES_TAB);
});

test("a tab says what is left in Your builds' words, and ready only when everything was checked", () => {
  assert.equal(tabStatus(n({})), "ready");
  assert.equal(tabStatus(n({ todo: 3, get: 1, rank: 2 })), "1 to get, 2 to rank up");
  assert.equal(tabStatus(n({ todo: 2, rank: 2 })), "2 to rank up");
  assert.equal(tabStatus(n({ todo: 1, build: 1 })), "1 to build or claim");
  assert.equal(tabStatus(n({ unchecked: 2 })), "2 couldn't be checked", "not ready: it isn't known");
  assert.equal(tabStatus(n({ of: 0 })), "nothing to check", "an empty build isn't ready");
  // The page's own count, but for what couldn't be checked, which the tab's tooltip and the build say.
  const both = n({ todo: 5, get: 5, unchecked: 2 });
  assert.equal(tabStatus(both), "5 to get");
  assert.ok(buildStatus(both).startsWith(tabStatus(both)));
});

test("many saved builds: a few tabs, the open one always among them, the rest a click away", () => {
  const own = Array.from({ length: 12 }, (_, i) => b(`b${i}`));
  const tabs = buildTabs({ low: [...own.map((x) => s(x, "low", true)), s(b("o", { source: "orbiter" }), "low", false, "orbiter")], medium: [], high: [] }, own);
  const few = fewTabs(tabs, "b9", false);
  assert.deepEqual(keys(few.tabs), ["b0", "b1", "b2", "b9", "live:low"]);
  assert.equal(few.more, 8);
  assert.deepEqual(keys(fewTabs(tabs, "b0", false).tabs), ["b0", "b1", "b2", "live:low"]);
  assert.deepEqual(fewTabs(tabs, "b0", true), { tabs, more: 0 });
  // One more than fits isn't worth a button.
  const four = buildTabs({ ...none, low: own.slice(0, 4).map((x) => s(x, "low", true)) }, own);
  assert.deepEqual(fewTabs(four, "b0", false), { tabs: four, more: 0 });
});

test("a build's name on its tab is the one on its card", () => {
  assert.equal(buildTitle(b("a", { title: "Mine" })), "Mine");
  assert.equal(buildTitle(b("a", { source: "pasted" })), "Pasted build");
  assert.equal(buildTitle(b("a", { source: NOX })), "Nox's Frame build");
  assert.equal(buildTitle(b("a", { source: "orbiter", title: "MyOrbiter's suggestion (Veteran, Nuke)" })), "Veteran, Nuke");
  assert.equal(buildTitle(b("a", { source: "orbiter" })), "MyOrbiter's suggestion");
});

test("the other sites' tab says how many older builds are hidden, also when a site didn't answer", () => {
  const w = (x: Partial<Parameters<typeof sitesWord>[0]> = {}) => sitesWord({ reading: false, failed: null, hidden: 0, nox: true, ...x });
  assert.equal(w({ hidden: 2, failed: "Nox's Frame" }), "2 older hidden, Nox's Frame didn't answer");
  assert.equal(w({ hidden: 2 }), "2 older hidden");
  assert.equal(w({ failed: "Nox's Frame" }), "Nox's Frame didn't answer");
  assert.equal(w({ reading: true, hidden: 2 }), "reading…", "the count isn't known yet");
  assert.equal(w(), "Overframe, Nox's Frame");
  assert.equal(w({ nox: false }), "Overframe");
});

const page = readFileSync(new URL("../src/lib/tabs/Builds.svelte", import.meta.url), "utf8");

test("the age setting is in the part for other sites, and saving an Overframe link opens no build", () => {
  const sites = page.slice(page.indexOf('class="sites"'));
  assert.ok(page.includes('class="sites"') && sites.includes('class="age"'));
  assert.ok(!page.slice(0, page.indexOf('class="sites"')).includes('class="age"'));
  assert.match(page.slice(page.indexOf("  function keep("), page.indexOf("  const later")), /isOverframe\(b\) \? SITES_TAB : b\.id/);
});

test("the page's tabs hold every saved build whatever its age, and opening one shows no other old ones", () => {
  assert.match(page, /arrange\(savedAll, site, suggested, tierFor\)/);
  assert.doesNotMatch(page, /filterByAge\(savedAll/);
  assert.match(page.slice(page.indexOf("  function unhide("), page.indexOf("  function bring(")), /!savedAll\.some\(\(x\) => x\.id === b\.id\)/);
});
