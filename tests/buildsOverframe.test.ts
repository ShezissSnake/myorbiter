// Overframe's popular builds (src/lib/core/builds/overframeList.ts): the bundled list file, the
// listing rule (at most 5 per item, the most voted updated within two years), loading from the
// app's own assets only, the shipped file holding list fields only, and the item's own page on
// Overframe (formed from the list's number for the item, checked like a build's page). Also the
// refresh script's matching (scripts/overframe-popular.ts): paths carried from the previous list.
//
// tests/fixtures/overframe/popular.json: a few rows shaped like the real file (authors replaced),
// plus rows the parser must drop (an outside link, a bad date, a repeated id).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  isBuildPath,
  isItemPath,
  itemIdOf,
  loadOverframe,
  matchRate,
  overframeBuildUrl,
  overframeFor,
  overframeItemPage,
  overframeItemUrl,
  overframeWithinAge,
  parseOverframeFile,
  resetOverframe,
  OVERFRAME_FILE,
  OVERFRAME_MAX_AGE_DAYS,
  OVERFRAME_SHOWN,
  type OverframeFile,
} from "../src/lib/core/builds";
import { matchOverframeRows, type OverframeRow } from "../scripts/overframe-popular";
import type { CatalogItem } from "../src/lib/core/types";

const RAW = JSON.parse(readFileSync(new URL("./fixtures/overframe/popular.json", import.meta.url), "utf8"));
const FILE = parseOverframeFile(RAW) as OverframeFile;
const NOW = Date.parse("2026-11-03T12:00:00Z");
const MESA = "/Lotus/Powersuits/Cowgirl/MesaPrime";

test("the file: entries without a build path or with bad dates are dropped, ids once", () => {
  assert.ok(FILE);
  assert.equal(FILE.collected, "2026-11-03T19:22:13Z");
  assert.deepEqual(FILE.builds.map((b) => b.id), [11, 12, 13, 14, 15, 16, 17, 21]);
  assert.equal(FILE.builds.find((b) => b.id === 21)?.uniqueName, undefined);
  assert.equal(parseOverframeFile(null), null);
  assert.equal(parseOverframeFile({ builds: [] }), null, "no collected date");
  assert.equal(parseOverframeFile([]), null);
});

test("build paths: only overframe.gg build pages are linked", () => {
  assert.ok(isBuildPath("/build/374539/revenant-prime/the-lich-king/"));
  assert.ok(!isBuildPath("https://example.com/build/1/"));
  assert.ok(!isBuildPath("/user/2890/ninjase/"));
  assert.ok(!isBuildPath("/build/1/x/?ref=myorbiter"));
  assert.equal(overframeBuildUrl("/build/12/mesa-prime/gunslinger/"), "https://overframe.gg/build/12/mesa-prime/gunslinger/");
  // Slugs in other scripts are real (Overframe keeps them), and stay on the build page.
  assert.ok(isBuildPath("/build/807531/quatz/квтц/"));
  assert.ok(isBuildPath("/build/288950/wisp/one-true-goddess-700~900-strength/"));
});

test("build paths: nothing that could leave overframe.gg/build/ once the browser reads it", () => {
  for (const p of [
    "/build/1/../../user/2890/",
    "/build/1/./x/",
    "/build/1/..\\..\\evil/",
    "/build/1/%2e%2e/%2e%2e/evil/",
    "/build/1/x#frag",
    "/build/1//evil.example/x",
    "/build//x/",
    "/build/1/x\u202e/",
    "/build/1/x\u200b/",
    "/build/1/a b/",
    "//evil.example/build/1/",
    "/build/12345678901/x/",
  ])
    assert.ok(!isBuildPath(p), JSON.stringify(p));
});

test("the file's text: hidden characters out, lengths capped, odd catalog paths dropped", () => {
  const row = { id: 99, path: "/build/99/mesa-prime/x/", item: "Mesa Prime", created: "2026-01-01", updated: "2026-10-01", category: "warframes" };
  const file = parseOverframeFile({
    collected: "2026-11-03T19:22:13Z",
    builds: [
      { ...row, title: "Gun\u202eslinger\u200b \u2066mesa\u2069 ❤\ufe0f", author: "a\u0000uthor\u{e0041}", patch: "Update 44.0\u200d", uniqueName: "/Lotus/Powersuits/Cowgirl/MesaPrime" },
      { ...row, id: 100, title: "x".repeat(500), author: "y".repeat(200), uniqueName: "https://evil.example/" },
      { ...row, id: 101, title: "\u200b\u202e" },
    ],
  });
  assert.ok(file);
  assert.deepEqual(file.builds.map((b) => b.id), [99, 100], "a title of nothing but hidden characters is no title");
  assert.equal(file.builds[0].title, "Gunslinger mesa ❤\ufe0f");
  assert.equal(file.builds[0].author, "author");
  assert.equal(file.builds[0].patch, "Update 44.0");
  assert.equal(file.builds[0].uniqueName, "/Lotus/Powersuits/Cowgirl/MesaPrime");
  assert.equal(file.builds[1].title.length, 200);
  assert.equal(file.builds[1].author.length, 80);
  assert.equal(file.builds[1].uniqueName, undefined);
});

test("overframeFor: the listing rule by default, 5 most voted updated within two years", () => {
  assert.equal(OVERFRAME_SHOWN, 5);
  assert.equal(OVERFRAME_MAX_AGE_DAYS, 730);
  const r = overframeFor(FILE, MESA, { now: NOW });
  // 11 (5000 votes) was updated 2023-11-11: older than two years, so it's left out.
  assert.deepEqual(r.builds.map((b) => b.id), [12, 13, 15, 17, 14], "35 votes each: 17 was updated later than 14");
  assert.equal(r.total, 7);
  assert.equal(r.older, 1);
});

test("overframeFor: equal votes go to the most recently updated; limit and age can be set", () => {
  const r = overframeFor(FILE, MESA, { now: NOW, limit: 10, minVotes: 0 });
  assert.deepEqual(r.builds.map((b) => b.id), [12, 13, 15, 17, 14, 16]);
  assert.deepEqual(overframeFor(FILE, MESA, { now: NOW, maxAgeDays: 0, limit: 1, minVotes: 0 }).builds.map((b) => b.id), [11]);
  assert.deepEqual(overframeFor(FILE, MESA, { now: NOW, maxAgeDays: 30, minVotes: 0 }).builds.map((b) => b.id), [15, 17, 14, 16]);
  assert.equal(overframeFor(FILE, MESA, { now: NOW, limit: 0 }).builds.length, 0);
});

test("overframeFor: only popular builds, 10 votes or more by default", () => {
  const all = overframeFor(FILE, MESA, { now: NOW, limit: 10, minVotes: 0 }).builds;
  const shown = overframeFor(FILE, MESA, { now: NOW, limit: 10 }).builds;
  assert.deepEqual(shown.map((b) => b.id), all.filter((b) => b.score >= 10).map((b) => b.id));
  assert.ok(shown.every((b) => b.score >= 10));
});

test("overframeFor: an unmatched build is found by the item's name; nothing for other items or no file", () => {
  assert.equal(overframeFor(FILE, "/Lotus/Somewhere/PanzerClaws", { now: NOW }).builds.length, 0);
  assert.deepEqual(overframeFor(FILE, "/Lotus/Somewhere/PanzerClaws", { now: NOW, name: "panzer claws" }).builds.map((b) => b.id), [21]);
  assert.equal(overframeFor(FILE, "/Lotus/Powersuits/Excalibur/Excalibur", { now: NOW, name: "Excalibur" }).total, 0);
  assert.deepEqual(overframeFor(null, MESA), { builds: [], total: 0, older: 0 });
});

test("age: by the updated day, whole days counted", () => {
  const d = (s: string) => ({ updated: s });
  assert.ok(overframeWithinAge(d("2024-11-03"), 730, NOW));
  assert.ok(!overframeWithinAge(d("2024-11-01"), 730, NOW));
  assert.ok(overframeWithinAge(d("2001-01-01"), 0, NOW));
});

test("loadOverframe: reads the app's own file once, never a web address", async () => {
  resetOverframe();
  const asked: string[] = [];
  const get = async (u: string) => {
    asked.push(u);
    return RAW;
  };
  const a = await loadOverframe(get);
  const b = await loadOverframe(get);
  assert.equal(a, b);
  assert.deepEqual(asked, [OVERFRAME_FILE]);
  assert.ok(OVERFRAME_FILE.startsWith("/") && !OVERFRAME_FILE.includes("overframe.gg"));
  resetOverframe();
  assert.equal(await loadOverframe(async () => Promise.reject(new Error("missing"))), null);
  resetOverframe();
});

test("the shipped file: list fields only, every link a build page, dated", () => {
  const raw = JSON.parse(readFileSync(new URL("../public/data/overframe/popular.json", import.meta.url), "utf8"));
  const file = parseOverframeFile(raw);
  assert.ok(file);
  assert.equal(file.builds.length, raw.builds.length, "every row parses");
  assert.match(raw.permission, /lists only/);
  const allowed = new Set(["id", "path", "title", "item", "uniqueName", "itemId", "author", "score", "formas", "created", "updated", "patch", "category"]);
  for (const b of raw.builds) {
    for (const k of Object.keys(b)) assert.ok(allowed.has(k), `unexpected field ${k}`);
    assert.ok(isBuildPath(b.path), b.path);
    assert.equal(new URL(overframeBuildUrl(b.path)).host, "overframe.gg");
    assert.ok(itemIdOf(b.itemId) != null, `item number of ${b.id}`);
    assert.ok(overframeItemUrl(b)?.startsWith("https://overframe.gg/items/arsenal/"), `item page of ${b.id}`);
    for (const k of ["title", "item", "author", "patch"]) assert.doesNotMatch(String(b[k] ?? ""), /[\u0000-\u001f\u007f-\u009f\u200b\u200c\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/u, `${k} of ${b.id} has a hidden character`);
  }
  assert.ok(matchRate(file) > 0.9);
});

// Rows as the refreshed file has them: the list's number for each build's item.
const numbered = (builds: Record<string, unknown>[]) => parseOverframeFile({ collected: "2026-12-01T10:27:30Z", builds }) as OverframeFile;
const ROW = { path: "/build/12/mesa-prime/gunslinger/", title: "Gunslinger", item: "Mesa Prime", author: "beta", score: 50, formas: 3, created: "2022-01-04", updated: "2026-08-10", patch: "Update 43.0", category: "warframes", uniqueName: MESA };

test("item numbers: only a whole number in range is taken; anything else is left out, not guessed", () => {
  const file = numbered([
    { ...ROW, id: 1, itemId: 8052 },
    { ...ROW, id: 2, itemId: "8052" },
    { ...ROW, id: 3, itemId: 80.52 },
    { ...ROW, id: 4, itemId: -1 },
    { ...ROW, id: 5, itemId: 0 },
    { ...ROW, id: 6, itemId: 1e12 },
    { ...ROW, id: 7, itemId: Number.NaN },
    { ...ROW, id: 8, itemId: null },
    { ...ROW, id: 9, itemId: { n: 8052 } },
    { ...ROW, id: 10 },
  ]);
  assert.equal(file.builds.length, 10, "a bad number drops the number, not the build");
  assert.deepEqual(file.builds.map((b) => b.itemId), [8052, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined]);
  assert.ok(file.builds.slice(1).every((b) => !("itemId" in b)));
  assert.equal(overframeItemUrl(file.builds[0]), "https://overframe.gg/items/arsenal/8052/mesa-prime/");
  for (const b of file.builds.slice(1)) assert.equal(overframeItemUrl(b), null, `build ${b.id}`);
  assert.equal(itemIdOf(999_999), 999_999);
  assert.equal(itemIdOf(1_000_000), null);
});

test("item pages: only overframe.gg/items/arsenal/<number>/<name>/, nothing that could leave it", () => {
  assert.ok(isItemPath("/items/arsenal/8052/citrine-prime/"));
  assert.ok(isItemPath("/items/arsenal/4249/kuva-nukor/"));
  for (const p of [
    "/items/arsenal/8052/citrine-prime",
    "/items/arsenal/8052/../../user/1/",
    "/items/arsenal/8052/./",
    "/items/arsenal/8052/%2e%2e/",
    "/items/arsenal/8052/a b/",
    "/items/arsenal/8052/x?ref=1/",
    "/items/arsenal/8052/x#y/",
    "/items/arsenal/8052/x\u200b/",
    "/items/arsenal/8052/квтц/",
    "/items/arsenal/8052//evil.example/",
    "//evil.example/items/arsenal/1/x/",
    "/items/arsenal/0/x/",
    "/items/arsenal/08052/x/",
    "/items/arsenal/1234567/x/",
    "/items/other/8052/x/",
    "/build/1/x/",
    "https://evil.example/items/arsenal/1/x/",
  ])
    assert.ok(!isItemPath(p), JSON.stringify(p));
  assert.equal(overframeItemUrl({ path: "/build/807531/quatz/квтц/", itemId: 12 }), "https://overframe.gg/items/arsenal/12/quatz/");
  // An item named in another script, or a path that isn't a build's: no item page (never a guess).
  assert.equal(overframeItemUrl({ path: "/build/807531/квтц/x/", itemId: 12 }), null);
  assert.equal(overframeItemUrl({ path: "/build/1/../../user/", itemId: 12 }), null);
  assert.equal(overframeItemUrl({ path: "https://evil.example/build/1/x/", itemId: 12 }), null);
});

test("overframeItemPage: a catalog item's page by its path, or by name for unmatched builds; none without builds or numbers", () => {
  const file = numbered([
    { ...ROW, id: 1, itemId: 8052 },
    { ...ROW, id: 2, itemId: 8052, path: "/build/2/mesa-prime/other/", score: 1, updated: "2019-01-01" },
    { ...ROW, id: 3, item: "Panzer Claws", path: "/build/3/panzer-claws/x/", category: "sentinels", uniqueName: undefined, itemId: 2001 },
    { ...ROW, id: 4, item: "Excalibur", path: "/build/4/excalibur/x/", uniqueName: "/Lotus/Powersuits/Excalibur/Excalibur" },
    { ...ROW, id: 5, item: "Ash", path: "/build/5/ash/x/", uniqueName: "/Lotus/Powersuits/Ninja/Ninja", itemId: 3 },
    { ...ROW, id: 6, item: "Ash", path: "/build/6/ash/y/", uniqueName: "/Lotus/Powersuits/Ninja/Ninja", itemId: 4 },
  ]);
  assert.equal(overframeItemPage(file, { uniqueName: MESA, name: "Mesa Prime" }), "https://overframe.gg/items/arsenal/8052/mesa-prime/");
  assert.equal(overframeItemPage(file, { uniqueName: "/Lotus/Somewhere/PanzerClaws", name: "Panzer Claws" }), "https://overframe.gg/items/arsenal/2001/panzer-claws/");
  assert.equal(overframeItemPage(file, { uniqueName: "/Lotus/Somewhere/PanzerClaws" }), null, "by name only when given one");
  assert.equal(overframeItemPage(file, { uniqueName: "/Lotus/Powersuits/Excalibur/Excalibur", name: "Excalibur" }), null, "its builds carry no number");
  assert.equal(overframeItemPage(file, { uniqueName: "/Lotus/Powersuits/Ninja/Ninja", name: "Ash" }), null, "two numbers: no guess");
  assert.equal(overframeItemPage(file, { uniqueName: "/Lotus/Powersuits/Volt/Volt", name: "Volt" }), null, "an item without builds");
  assert.equal(overframeItemPage(null, { uniqueName: MESA, name: "Mesa Prime" }), null);
});

test("an older file without item numbers still reads, and gives no item page", () => {
  assert.equal(FILE.builds.length, 8);
  assert.ok(FILE.builds.every((b) => b.itemId === undefined));
  assert.equal(overframeItemPage(FILE, { uniqueName: MESA, name: "Mesa Prime" }), null);
  assert.equal(overframeFor(FILE, MESA, { now: NOW }).builds.length, 5, "its builds still list");
});

test("the Builds page offers the item's page beside the builds, only when there is one", () => {
  const ui = readFileSync(new URL("../src/lib/ui/builds/OverframeList.svelte", import.meta.url), "utf8");
  assert.match(ui, /const page = \$derived\(overframeItemPage\(file \?\? null, item\)\);/);
  assert.match(ui, /\{#if page\}\s*\{@const url = page\}/);
  assert.match(ui, /onclick=\{\(\) => openUrl\(url\)\}><Opening url=\{url\}>\{OVERFRAME_SITE\}'s page for \{item\.name\}, with all its builds/);
  assert.match(ui, /onclick=\{\(\) => openUrl\(overframeBuildUrl\(b\.path\)\)\}/, "each build still opens its own page");
});

// The refresh script's matching: the previous list records which name in which list is which path.
const cat = (uniqueName: string, name: string) => ({ uniqueName, name, category: "Warframes", type: "Warframe", productCategory: "Suits" }) as CatalogItem;
const CATALOG = [cat("/Lotus/Powersuits/Cowgirl/MesaPrime", "Mesa Prime"), cat("/Lotus/Powersuits/Ninja/Ninja", "Ash"), cat("/Lotus/Powersuits/Volt/Volt", "Volt")];
const raw = (id: number, item: string, category: OverframeRow["category"] = "warframes"): OverframeRow => ({ id, path: `/build/${id}/x/y/`, title: "t", item, author: "a", score: id, formas: 0, created: "2026-01-01", updated: "2026-01-01", patch: "Update 44.0", category, itemId: id });

test("refresh: a kept item keeps the previous list's path, even where the catalog differs or lacks it", () => {
  const previous = [
    { item: "Panzer Claws", category: "sentinels" as const, uniqueName: "/Lotus/Types/Friendly/Pets/PanzerClaws" },
    { item: "Mesa Prime", category: "warframes" as const, uniqueName: "/Lotus/Powersuits/Cowgirl/MesaPrimeOld" },
  ];
  const { builds, report } = matchOverframeRows([raw(1, "Panzer Claws", "sentinels"), raw(2, "mesa prime")], CATALOG, previous);
  assert.equal(builds.find((b) => b.id === 1)?.uniqueName, "/Lotus/Types/Friendly/Pets/PanzerClaws", "not in the catalog: carried");
  assert.equal(builds.find((b) => b.id === 2)?.uniqueName, "/Lotus/Powersuits/Cowgirl/MesaPrimeOld", "the carried path wins");
  assert.deepEqual([...report.differs], [["mesa prime (warframes)", { kept: "/Lotus/Powersuits/Cowgirl/MesaPrimeOld", catalog: "/Lotus/Powersuits/Cowgirl/MesaPrime" }]]);
  assert.equal(report.carried, 2);
  assert.equal(builds[0].itemId, 2, "the item's number is kept; sorted by votes");
  // The same name in another list is another item: not carried.
  assert.equal(matchOverframeRows([raw(3, "Panzer Claws", "primary-weapons")], CATALOG, previous).builds[0].uniqueName, undefined);
});

test("refresh: a name the previous list gave two paths is not carried, and is reported", () => {
  const previous = [
    { item: "Ash", category: "warframes" as const, uniqueName: "/Lotus/Powersuits/Ninja/Ninja" },
    { item: "Ash", category: "warframes" as const, uniqueName: "/Lotus/Powersuits/Ninja/NinjaOther" },
    { item: "Zephyr", category: "warframes" as const, uniqueName: "/Lotus/Powersuits/Tengu/Tengu" },
    { item: "Zephyr", category: "warframes" as const, uniqueName: "/Lotus/Powersuits/Tengu/TenguOther" },
  ];
  const { builds, report } = matchOverframeRows([raw(1, "Ash"), raw(2, "Zephyr")], CATALOG, previous);
  assert.deepEqual([...report.clashes.keys()].sort(), ["Ash (warframes)", "Zephyr (warframes)"]);
  assert.equal(builds.find((b) => b.id === 1)?.uniqueName, "/Lotus/Powersuits/Ninja/Ninja", "falls to the catalog");
  assert.equal(builds.find((b) => b.id === 2)?.uniqueName, undefined, "nothing in the catalog: by name");
  assert.equal(report.carried, 0);
});

test("refresh: a new item falls to the catalog, or keeps its name only", () => {
  const { builds, report } = matchOverframeRows([raw(1, "Volt"), raw(2, "Lizzie", "primary-weapons")], CATALOG, []);
  assert.equal(builds.find((b) => b.id === 1)?.uniqueName, "/Lotus/Powersuits/Volt/Volt");
  assert.equal(builds.find((b) => b.id === 2)?.uniqueName, undefined);
  assert.equal(builds.find((b) => b.id === 2)?.item, "Lizzie");
  assert.deepEqual([...report.unmatched], [["Lizzie (primary-weapons)", 1]]);
  assert.deepEqual([report.matched, report.fromCatalog, report.carried], [1, 1, 0]);
});
