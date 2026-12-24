// While Varzia sells a prime, every page leads to her relic and none calls the prime vaulted: her
// relic is first in a part's list and not dimmed, a set carries her mark, and "Vaulted" as a filter
// leaves hers out. A relic that really is vaulted says what can be done about it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel, type Model } from "../src/lib/core/model";
import { describe } from "../src/lib/core/describe";
import { collectionItem } from "../src/lib/core/collection";
import { masteryRows, partRows, setRows, vaultedLine } from "../src/lib/core/views";
import { filterGaps, crackRows } from "../src/lib/core/advice";
import type { Bundle, CatalogItem, InventoryRow, Live, RelicEntry } from "../src/lib/core/types";

const page = (f: string) => readFileSync(`src/lib/${f}`, "utf8");

// Two primes of two parts each. Example Prime's Blade is in eight relics, hers with the worst odds.
const prime = (name: string): CatalogItem => ({
  uniqueName: `/P/${name}`, name: `${name} Prime`, category: "Melee", masterable: true, isPrime: true, vaulted: true,
  components: ["Blueprint", "Blade"].map((p) => ({ uniqueName: `/P/${name}${p}`, name: p, itemCount: 1, ducats: 45 })),
}) as unknown as CatalogItem;
const EXAMPLE = prime("Example");
const OTHER = prime("Other");
const path = (base: string) => `/R/${base.replace(" ", "")}`;
const relic = (base: string, rewards: string[], chance = 11, vaulted = true): RelicEntry[] =>
  (["Intact", "Radiant"] as const).map((r) => ({ uniqueName: `${path(base)}${r === "Intact" ? "Bronze" : "Platinum"}`, name: `${base} ${r}`, vaulted, rewards: rewards.map((name) => ({ name, rarity: "Uncommon", chance: r === "Intact" ? chance : chance + 5 })) }) as unknown as RelicEntry);
const OLD = ["Axi A1", "Axi B2", "Axi C3", "Axi D4", "Axi E5", "Axi F6", "Axi G7"];
const HERS = "Lith V9";
const RELICS = [
  ...OLD.flatMap((b) => relic(b, ["Example Prime Blade"], 25)),
  ...relic(HERS, ["Example Prime Blade", "Example Prime Blueprint"], 2),
  ...relic("Neo O1", ["Other Prime Blade", "Forma Blueprint"]),
  ...relic("Meso K1", ["Other Prime Blade", "Forma Blueprint"]),
  ...relic("Meso L2", ["Other Prime Blueprint", "Forma Blueprint"]),
];
const held = (id: string, name: string, category: string, quantity = 1) => ({ item_id: id, name, category, quantity, rank: null }) as unknown as InventoryRow;
const holds = (base: string, n = 1) => held(`${path(base)}Bronze`, `${base} Intact`, "relic", n);
const part = (name: string, p: string, n = 1) => held(`/P/${name}${p}`, `${name} Prime ${p}`, "prime_part", n);
const sells = (...what: string[]): Live => ({ fissures: null, resurgence: what.map((uniqueName) => ({ uniqueName, item: "", ducats: null, credits: 1 })), resurgenceExpiry: null }) as unknown as Live;
const hersNow = sells(`${path(HERS)}Bronze`);
const model = (inventory: InventoryRow[], live: Live, relics = RELICS): Model =>
  buildModel({ observed_at: 1, inventory, catalog: [EXAMPLE, OTHER], relics, prices: { prices: {}, max_rank_prices: {} } } as unknown as Bundle, live);

const BLADE = "Example Prime Blade";
const hoverRelics = (m: Model) => {
  const d = describe(m, BLADE);
  assert.equal(d?.kind, "part");
  return d?.kind === "part" ? d.relics.map((r) => r.base) : [];
};
const masteryRelics = (m: Model) => masteryRows(m).find((r) => r.unique === EXAMPLE.uniqueName)!.missingParts.find((p) => p.name === BLADE)!.sources.map((r) => r.base);

test("her relic comes first for the part, with none held and behind more held relics than a page shows", () => {
  for (const inventory of [[], OLD.map((b) => holds(b, 3))]) {
    const m = model(inventory, hersNow);
    assert.equal(hoverRelics(m)[0], HERS, "hover card");
    assert.equal(masteryRelics(m)[0], HERS, "Mastery");
    assert.equal(hoverRelics(m).length, 8, "none left out");
  }
});

test("after hers, the ones held, then the ones still to be had, then the best odds; without her, as before", () => {
  const relics = [...relic("Axi Z1", [BLADE], 2, false), ...RELICS];
  const inventory = [holds("Axi D4")];
  assert.deepEqual(hoverRelics(model(inventory, hersNow, relics)).slice(0, 4), [HERS, "Axi D4", "Axi Z1", "Axi A1"]);
  const gone = hoverRelics(model(inventory, sells(), relics));
  assert.deepEqual(gone.slice(0, 3), ["Axi D4", "Axi Z1", "Axi A1"]);
  assert.equal(gone.at(-1), HERS, "her rotation over: vaulted, with the worst odds");
});

test("the item's page, Prime parts, Inventory, the hover card and Mastery take the one order, name hers and dim only the vaulted", () => {
  for (const f of ["ItemDetails.svelte", "tabs/Parts.svelte", "tabs/Inventory.svelte"]) {
    assert.match(page(f), /partRelics\(model, [pr]\.name\)/, f);
    assert.doesNotMatch(page(f), /sourcesByReward/, `${f}: no list of its own`);
  }
  for (const f of ["ItemDetails.svelte", "HoverCard.svelte", "tabs/Parts.svelte", "tabs/Inventory.svelte", "tabs/Mastery.svelte"]) {
    assert.match(page(f), /class:vaulted=\{[rs]\.kind === "vaulted"\}/, `${f}: hers isn't dimmed`);
    assert.doesNotMatch(page(f), /class:vaulted=\{[rs]\.vaulted/, f);
    assert.match(page(f), /\{#if [rs]\.varzia\} ?<\w+[^>]*>Varzia</, `${f}: hers is named`);
  }
});

test("a set she sells the relics for carries her mark, as its parts, Foundry and the item's page do", () => {
  const inventory = [part("Example", "Blade"), part("Example", "Blueprint")];
  const m = model(inventory, hersNow);
  const row = () => setRows(m).find((r) => r.name === "Example Prime")!;
  assert.deepEqual(partRows(m).map((p) => p.availability), ["resurgence", "resurgence"]);
  assert.equal(row().availability, "resurgence");
  assert.equal(collectionItem(m, EXAMPLE).resurgence, true, "though only her relics are in stock, not the whole prime");
  // Whole in her stock, and no relic of hers read: the same.
  const whole = model(inventory, sells("/Lotus/StoreItems/P/Example", "/P/Example"));
  assert.equal(setRows(whole)[0].availability, "resurgence");
  // Not hers: vaulted, on all of them.
  const gone = model(inventory, sells());
  assert.equal(setRows(gone)[0].availability, "vaulted");
  assert.equal(collectionItem(gone, EXAMPLE).resurgence, false);
});

test("a prime with a part she has no relic for stays vaulted: that part can only be traded for", () => {
  const relics = [...relic(HERS, [BLADE]), ...relic("Axi A1", ["Example Prime Blueprint"])];
  const m = model([part("Example", "Blade")], hersNow, relics);
  assert.equal(setRows(m)[0].availability, "vaulted");
  assert.equal(collectionItem(m, EXAMPLE).resurgence, false);
});

test("a prime companion's weapon is where its companion is: hers with it, and vaulted once she's gone", () => {
  const verglas = { uniqueName: "/P/VerglasPrime", name: "Verglas Prime", category: "Primary", masterable: true, isPrime: true, vaulted: true, components: [] } as unknown as CatalogItem;
  const nautilus = { ...prime("Nautilus"), name: "Nautilus Prime" };
  const at = (live: Live) => {
    const m = buildModel({ observed_at: 1, inventory: [], catalog: [nautilus, verglas], relics: relic("Lith N9", ["Nautilus Prime Blade", "Nautilus Prime Blueprint"]), prices: { prices: {}, max_rank_prices: {} } } as unknown as Bundle, live);
    return [nautilus, verglas].map((i) => collectionItem(m, i)).map((c) => (c.resurgence ? "resurgence" : c.vaulted ? "vaulted" : ""));
  };
  assert.deepEqual(at(sells(`${path("Lith N9")}Bronze`)), ["resurgence", "resurgence"]);
  assert.deepEqual(at(sells()), ["vaulted", "vaulted"]);
});

test("Sets shows each set's own mark, and no page's Vaulted filter or count takes hers in", () => {
  assert.doesNotMatch(page("tabs/Sets.svelte"), /<Avail v="vaulted"/);
  assert.equal(page("tabs/Sets.svelte").match(/<Avail v=\{r\.availability\} \/>/g)?.length, 2);
  const relicsPage = page("tabs/Relics.svelte");
  assert.match(relicsPage, /vault === "vaulted" \? r\.kind === "vaulted"/);
  assert.match(relicsPage, /label="Vaulted kinds"[^\n]*r\.kind === "vaulted"/);
  assert.doesNotMatch(relicsPage, /wait for Varzia/);
  const parts = page("tabs/Parts.svelte");
  assert.doesNotMatch(parts, /r\.availability === "vaulted" \|\| r\.availability === "resurgence"/);
  assert.match(parts, /\{ v: "resurgence", label: "Varzia"/, "hers have a filter of their own, as on Relics");
  assert.doesNotMatch(page("ui/Avail.svelte"), /resurgence: "Vaulted/);
  assert.doesNotMatch(page("tabs/Guide.svelte"), /<Avail v="resurgence" \/><\/span><span>vaulted/);
});

test("Planner's Vaulted only leaves her relics and the sets only they finish out", () => {
  const inventory = [part("Example", "Blueprint"), holds(HERS)];
  const gapsOf = (m: Model) => filterGaps(m, crackRows(m, 2, 1), true, () => true).map((g) => g.set);
  assert.deepEqual(gapsOf(model(inventory, sells())), ["Example Prime"]);
  assert.deepEqual(gapsOf(model(inventory, hersNow)), []);
  assert.deepEqual(gapsOf(model([part("Example", "Blueprint")], hersNow)), [], "nor with none held");
  assert.equal(page("tabs/Planner.svelte").match(/!vaultedOnly \|\| r\.kind === "vaulted"/g)?.length, 2);
});

test("a vaulted relic: trade for it, or its parts in other relics when they are in any; Baro's are named as his", () => {
  const m = model([], sells());
  assert.equal(vaultedLine(m, "Meso K1"), "Vaulted: it drops nowhere now. Trade for it, or look for its parts in other relics.");
  assert.equal(vaultedLine(m, "Meso L2"), "Vaulted: it drops nowhere now. Trade for it: no other relic has its parts.");
  assert.equal(vaultedLine(m, "Neo O1"), "Vaulted: it drops nowhere now. Baro Ki'Teer sells it on some visits; until then, trade for it, or look for its parts in other relics.");
  assert.equal(vaultedLine(m, "Axi V9"), "Vaulted: it drops nowhere now. Trade for it.", "its rewards not known: nothing said of its parts");
  for (const base of ["Neo O1", "Axi A2", "Axi A5", "Axi M5", "Axi V8"]) assert.match(vaultedLine(m, base), /Baro Ki'Teer sells it on some visits/, base);
  for (const base of ["Axi A1", HERS, "Neo O2", "Axi V9"]) assert.doesNotMatch(vaultedLine(m, base), /Baro|Varzia/, base);
});
