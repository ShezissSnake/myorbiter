// "A reward you need, in gold" on the bounties (Home's Bounties, the Watching column's): a bounty
// pays parts of plain warframes, weapons and Necramechs, as "… Blueprint", none of them a Prime
// part. Both are drawn as the app draws them (rendered on the server), on a made-up collection.
import { effectRoot } from "./support/runes";
import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentHooks } from "./support/component-hooks";
import { buildModel, type Model } from "../src/lib/core/model";
import { invasionNeeds, type Invasion } from "../src/lib/core/invasions";
import { rewardMarks } from "../src/lib/core/rewardNeed";
import { alertNeeds, masteryHelp, type WorldAlert } from "../src/lib/core/worldNeeds";
import type { Bundle, InventoryRow, Live } from "../src/lib/core/types";

registerHooks(componentHooks);

const NOW = Date.now();
const at = (hours: number) => new Date(NOW + hours * 3_600_000).toISOString();
const FRAME = "/Lotus/Powersuits/Exampla/Exampla";
const R = "/Lotus/Types/Recipes/WarframeRecipes/Exampla";
const GUN = "/Lotus/Weapons/Tenno/ExampleGun";
const GUN_PARTS = "/Lotus/Types/Recipes/Weapons/WeaponParts/ExampleGun";
const MECH = "/Lotus/Powersuits/EntratiMech/ExampleMech";
const MECH_PARTS = "/Lotus/Types/Gameplay/InfestedMicroplanet/Resources/Mechs/ExampleMechPart";
const CELL = { uniqueName: "/Lotus/Types/Items/MiscItems/OrokinCell", name: "Orokin Cell", itemCount: 3 };
const frameParts = [
  { uniqueName: `${R}Blueprint`, name: "Blueprint", itemCount: 1, tradable: false },
  { uniqueName: `${R}ChassisComponent`, name: "Chassis", itemCount: 1, tradable: false },
  { uniqueName: `${R}HelmetComponent`, name: "Neuroptics", itemCount: 1, tradable: false },
  { uniqueName: `${R}SystemsComponent`, name: "Systems", itemCount: 1, tradable: false },
  CELL,
];
const frame = (components: unknown[] = frameParts) => ({ uniqueName: FRAME, name: "Exampla", category: "Warframes", masterable: true, components });
const gun = { uniqueName: GUN, name: "Example Gun", category: "Primary", masterable: true, components: [{ uniqueName: `${GUN_PARTS}Blueprint`, name: "Blueprint", itemCount: 1 }, { uniqueName: `${GUN_PARTS}Barrel`, name: "Barrel", itemCount: 2 }] };
// A Necramech's parts come named whole, and lie outside the recipes.
const mech = { uniqueName: MECH, name: "Examplemech", category: "Warframes", masterable: true, components: [{ uniqueName: `${MECH_PARTS}SystemsItem`, name: "Examplemech Capsule", itemCount: 1, tradable: false }] };
const inv = (item_id: string, name: string, category: string, quantity: number, mastered = false): InventoryRow => ({ item_id, name, category, quantity, mastered, image_name: null, rank: null, max_rank: null });
const modelOf = (rows: InventoryRow[] = [], foundry: Record<string, number> | null = null, catalog: unknown[] = [frame(), gun, mech], live?: Live, readAt: number | null = NOW / 1000 - 60): Model =>
  buildModel({ observed_at: readAt, inventory: rows, catalog, relics: [], prices: { prices: {}, max_rank_prices: {} } } as unknown as Bundle, live, foundry);

const NEUROPTICS = "Exampla Neuroptics Blueprint";
/** A Cetus bounty paying a mod at 6%, the rarest it has, and the frame's part at 9%. */
const live = {
  fissures: [], resurgence: null, resurgenceExpiry: null,
  syndicates: [{ syndicate: "Ostrons", expiry: at(1), jobs: [{ type: "Example Bounty", enemyLevels: [5, 15], rewardPoolDrops: [{ item: "Example Accord", chance: 6, rarity: "Rare" }, { item: NEUROPTICS, chance: 9, rarity: "Rare" }] }] }],
} as unknown as Live;

const { render } = await import("svelte/server");
const { loadSettings } = await import("../src/lib/backend");
(globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null };
const settings = await loadSettings();
settings.side.cards = ["bounties"];
const page = async (file: string) => ((await import(new URL(`../src/lib/${file}`, import.meta.url).href)) as { default: never }).default;
const Home = await page("tabs/Home.svelte");
const SideWatch = await page("ui/SideWatch.svelte");

/** What a page's Cetus line names, and whether it is in gold (the class that colours it). */
function line(where: "home" | "watching", rows: InventoryRow[] = [], opts: { console?: boolean; foundry?: Record<string, number>; unread?: boolean } = {}): { name: string; gold: boolean } {
  let body = "";
  const props = { model: modelOf(rows, opts.foundry ?? null, undefined, live, opts.unread ? null : undefined), live, mission: null, settings, go: () => {}, shortListings: [], liveAt: NOW, console: opts.console ?? false };
  effectRoot(() => (body = render(where === "home" ? Home : SideWatch, { props } as never).body))();
  // The name alone in its element, with or without the renderer's comment marks (<!---->) beside it.
  const hit = [...body.matchAll(/<(?:span|b|button)([^>]*)>(?:\s|<!--[^>]*-->)*(Example Accord|Exampla Neuroptics Blueprint)\s*</g)];
  assert.equal(hit.length, 1, `${where}: one reward named`);
  return { name: hit[0][2], gold: /class="[^"]*\b(gold|want)\b/.test(hit[0][1]) };
}

test("Home and Watching: a bounty's part of a warframe you don't have is named, in gold", () => {
  for (const where of ["home", "watching"] as const) assert.deepEqual(line(where), { name: NEUROPTICS, gold: true }, where);
});

test("Home and Watching: with the part held, or the warframe built or mastered, the rarest is named, not in gold", () => {
  const rarest = { name: "Example Accord", gold: false };
  for (const where of ["home", "watching"] as const) {
    assert.deepEqual(line(where, [inv(`${R}HelmetBlueprint`, NEUROPTICS, "blueprint", 1)]), rarest, `${where}: its blueprint held`);
    assert.deepEqual(line(where, [inv(`${R}HelmetComponent`, "Exampla Neuroptics", "resource", 1)]), rarest, `${where}: the part built`);
    assert.deepEqual(line(where, [], { foundry: { [`${R}HelmetBlueprint`]: 1 } }), rarest, `${where}: the part in the Foundry`);
    assert.deepEqual(line(where, [inv(FRAME, "Exampla", "frame", 1)]), rarest, `${where}: the warframe built`);
    assert.deepEqual(line(where, [], { foundry: { [`${R}Blueprint`]: 1 } }), rarest, `${where}: the warframe in the Foundry`);
    assert.deepEqual(line(where, [inv(FRAME, "Exampla", "frame", 0, true)]), rarest, `${where}: mastered`);
    assert.deepEqual(line(where, [], { console: true }), rarest, `${where}: a console has no inventory to go by`);
  }
});

test("Home and Watching: before the first inventory read nothing is called needed, and the read brings the gold", () => {
  for (const where of ["home", "watching"] as const) {
    assert.deepEqual(line(where, [], { unread: true }), { name: "Example Accord", gold: false }, `${where}: nothing read`);
    assert.deepEqual(line(where), { name: NEUROPTICS, gold: true }, `${where}: read, and not held`);
  }
});

test("a reward by name alone: every part's blueprint is known, a weapon's and a Necramech's too; a resource or a mod isn't", () => {
  const m = modelOf();
  const need = (name: string) => rewardMarks(m, { name }, []).need?.item ?? null;
  for (const name of ["Exampla Blueprint", "Exampla Chassis Blueprint", "Exampla Chassis", NEUROPTICS, "Exampla Systems Blueprint"]) assert.equal(need(name), "Exampla", name);
  for (const name of ["Example Gun Blueprint", "Example Gun Barrel", "Example Gun Barrel Blueprint"]) assert.equal(need(name), "Example Gun", name);
  for (const name of ["Examplemech Capsule", "Examplemech Capsule Blueprint"]) assert.equal(need(name), "Examplemech", name);
  for (const name of ["Orokin Cell", "Orokin Cell Blueprint", "Exampla Orokin Cell Blueprint", "Example Accord", "200 Endo", "Forma Blueprint"]) assert.equal(need(name), null, name);
});

test("a part that takes two is needed until two are held, built, as blueprints and in the Foundry together", () => {
  const have = (rows: InventoryRow[], foundry: Record<string, number> | null = null) => masteryHelp(modelOf(rows, foundry), { name: "Example Gun Barrel" })?.have ?? "enough";
  const built = inv(`${GUN_PARTS}Barrel`, "Example Gun Barrel", "resource", 1);
  assert.equal(have([]), 0);
  assert.equal(have([built]), 1);
  assert.equal(have([built, inv(`${GUN_PARTS}BarrelBlueprint`, "Example Gun Barrel Blueprint", "blueprint", 1)]), "enough");
  assert.equal(have([built], { [`${GUN_PARTS}BarrelBlueprint`]: 1 }), "enough");
});

test("an alert or an invasion paying a part's blueprint, by its path or its name, counts the same way", () => {
  const alert = (r: { uniqueName?: string; type: string }): WorldAlert[] => [{ id: "a", expiry: at(1), mission: { node: "Example (Earth)", type: "Survival", reward: { countedItems: [r] } } }];
  const invasion = (r: { uniqueName?: string; type: string }): Invasion[] => [{ id: "i", node: "Example (Earth)", attacker: { faction: "Grineer", reward: { countedItems: [{ ...r, count: 1 }] } } }];
  const held = modelOf([inv(`${R}ChassisComponent`, "Exampla Chassis", "resource", 1)]);
  for (const r of [{ type: "Exampla Chassis Blueprint" }, { uniqueName: `/Lotus/StoreItems${R.slice(6)}ChassisBlueprint`, type: "Exampla Chassis Blueprint" }]) {
    assert.deepEqual(alertNeeds(modelOf(), alert(r), NOW).mastery.map((x) => x.help?.item), ["Exampla"]);
    assert.deepEqual(invasionNeeds(modelOf(), invasion(r)).map((x) => x.item), ["Exampla"]);
    assert.deepEqual(alertNeeds(held, alert(r), NOW).mastery, [], "the part is built already");
    assert.deepEqual(invasionNeeds(held, invasion(r)), []);
  }
});

test("a catalog that comes to list the blueprint itself, or an item of a part's name, is taken at its word", () => {
  // Today the catalog lists the built part; listing the blueprint by its own name and path reads the same.
  const later = [frame([{ uniqueName: `${R}HelmetBlueprint`, name: "Neuroptics Blueprint", itemCount: 1, tradable: false }])];
  const need = (m: Model) => rewardMarks(m, { name: NEUROPTICS }, []).need?.item ?? null;
  assert.equal(need(modelOf()), "Exampla", "listed as the part");
  assert.equal(need(modelOf([], null, later)), "Exampla", "listed as the blueprint");
  assert.equal(need(modelOf([inv(`${R}HelmetBlueprint`, NEUROPTICS, "blueprint", 1)], null, later)), null, "held");
  // A name worked out from a part never stands in the way of one the catalog gives.
  const named = { uniqueName: "/Lotus/Weapons/Tenno/Other", name: "Exampla Neuroptics", category: "Primary", masterable: true, components: [{ uniqueName: "/Lotus/Types/Recipes/Weapons/OtherBlueprint", name: "Blueprint", itemCount: 1 }] };
  assert.equal(need(modelOf([], null, [frame(), named])), "Exampla Neuroptics");
});

test("a part two items list: its blueprint goes by the reward's name, and by its path alone to neither", () => {
  // Listed first, and taking Exampla's Neuroptics beside its own (the real catalog has such a pair).
  const O = "/Lotus/Types/Recipes/WarframeRecipes/Otherling";
  const other = {
    uniqueName: "/Lotus/Powersuits/Otherling/Otherling", name: "Otherling", category: "Warframes", masterable: true,
    components: [{ uniqueName: `${O}Blueprint`, name: "Blueprint", itemCount: 1 }, { uniqueName: `${O}HelmetComponent`, name: "Neuroptics", itemCount: 1 }, { uniqueName: `${R}HelmetComponent`, name: "Neuroptics", itemCount: 1 }],
  };
  const paid = (rows: InventoryRow[], name = NEUROPTICS, path = `${R}HelmetBlueprint`, catalog: unknown[] = [other, frame()]) => {
    const alert: WorldAlert[] = [{ id: "a", expiry: at(1), mission: { node: "Example (Earth)", type: "Survival", reward: { countedItems: [{ uniqueName: `/Lotus/StoreItems${path.slice(6)}`, type: name }] } } }];
    return alertNeeds(modelOf(rows, null, catalog), alert, NOW).mastery.map((x) => x.help?.item);
  };
  assert.deepEqual(paid([]), ["Exampla"]);
  assert.deepEqual(paid([inv(FRAME, "Exampla", "frame", 1)]), [], "Exampla built: the reward is not for Otherling");
  assert.deepEqual(paid([], "Otherling Neuroptics Blueprint", `${O}HelmetBlueprint`), ["Otherling"]);
  // A name the catalog doesn't know: the path alone tells only where one item lists the part.
  assert.deepEqual(paid([], "Example Helmet Blueprint"), []);
  assert.deepEqual(paid([], "Example Helmet Blueprint", `${O}HelmetBlueprint`), ["Otherling"]);
  // A name the catalog gives to something comes before a path worked out from a part.
  assert.deepEqual(paid([], "Example Gun", undefined, [frame(), gun]), ["Example Gun"]);
  // A catalog that no longer lists the part twice: the path alone is enough again.
  assert.deepEqual(paid([], "Example Helmet Blueprint", undefined, [frame()]), ["Exampla"]);
});
