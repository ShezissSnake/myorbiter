// Home's cards for Baro and Varzia say no more than was read: his stock before a read has brought
// it, a weapon mastered and then sold, Varzia's rotation and what she sells outside it, her stock on
// a console as api.warframestat.us and as the game's own file name it, and a weapon or warframe too
// new for the catalog, named whole however narrow the card. Home is drawn as the app draws it (rendered on the server), on a made-up
// collection.
import { effectRoot } from "./support/runes";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentHooks } from "./support/component-hooks";
import { buildModel } from "../src/lib/core/model";
import { baroStock } from "../src/lib/core/traders";
import type { Bundle, InventoryRow, Live } from "../src/lib/core/types";

registerHooks(componentHooks);

const NOW = Date.now();
const at = (hours: number) => new Date(NOW + hours * 3_600_000).toISOString();
const GUNS = "/Lotus/Weapons/Tenno/";
const gear = (uniqueName: string, name: string, category: string, extra = {}) => ({ uniqueName, name, category, masterable: true, components: [{ uniqueName: `${uniqueName}Blueprint`, name: "Blueprint", itemCount: 1 }], ...extra });
const catalog = [
  gear(`${GUNS}SoldGun`, "Sold Gun", "Primary"),
  gear(`${GUNS}HeldGun`, "Held Gun", "Primary"),
  gear(`${GUNS}NewGun`, "New Gun", "Primary"),
  gear("/Lotus/Powersuits/Trapper/TrapperPrime", "Vauban Prime", "Warframes", { isPrime: true }),
  { uniqueName: "/Lotus/Upgrades/Mods/HeldMod", name: "Held Mod", category: "Mods" },
];
const inv = (item_id: string, name: string, category: string, quantity: number, mastered = false): InventoryRow => ({ item_id, name, category, quantity, mastered, image_name: null, rank: null, max_rank: null });
const inventory = [
  inv(`${GUNS}SoldGun`, "Sold Gun", "weapon", 0, true),
  inv(`${GUNS}HeldGun`, "Held Gun", "weapon", 1),
  inv("/Lotus/Upgrades/Mods/HeldMod", "Held Mod", "mod", 1),
];
const none: Live = { fissures: [], resurgence: null, resurgenceExpiry: null };
const modelOf = (live: Live, rows = inventory, known: unknown[] = catalog) =>
  buildModel({ observed_at: NOW / 1000 - 60, inventory: rows, catalog: known, relics: [], prices: { prices: {}, max_rank_prices: {} } } as unknown as Bundle, live);

const sold = { uniqueName: "/Lotus/StoreItems/Weapons/Tenno/SoldGun", item: "Sold Gun", ducats: 300, credits: 1 };
const held = { uniqueName: "/Lotus/StoreItems/Weapons/Tenno/HeldGun", item: "Held Gun", ducats: 200, credits: 1 };
const fresh = { uniqueName: "/Lotus/StoreItems/Weapons/Tenno/NewGun", item: "New Gun", ducats: 250, credits: 1 };
const mod = { uniqueName: "/Lotus/StoreItems/Upgrades/Mods/HeldMod", item: "Held Mod", ducats: 100, credits: 1 };
const skin = { uniqueName: "/Lotus/StoreItems/Upgrades/Skins/Thing", item: "Some Skin", ducats: 500, credits: 1 };
const baroWith = (inventory?: unknown[]): Live => ({ ...none, baro: { activation: at(-1), expiry: at(47), location: "Example Relay (Earth)", ...(inventory ? { inventory } : {}) } }) as Live;

const { render } = await import("svelte/server");
const { loadSettings } = await import("../src/lib/backend");
(globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null };
const settings = await loadSettings();
const { mkt } = await import("../src/lib/marketStore.svelte");
mkt.items = [
  { id: "v", slug: "vauban_prime_set", name: "Vauban Prime Set", tags: ["prime", "set", "warframe"], thumb: null, gameRef: "/Lotus/Powersuits/Trapper/TrapperPrime" },
  { id: "b", slug: "stand_in_bow_prime_set", name: "Stand-in Bow Prime Set", tags: ["prime", "set", "weapon"], thumb: null, gameRef: "/Lotus/Weapons/Tenno/Bows/SampleBow/SampleBowPrime" },
] as never;
const { default: Home } = (await import(new URL("../src/lib/tabs/Home.svelte", import.meta.url).href)) as { default: never };

type Opts = { console?: boolean; rows?: InventoryRow[] };

/** One of Home's cards, as drawn. */
function markup(key: "baro" | "varzia", live: Live, opts: Opts = {}): string {
  let body = "";
  // A console has no item catalog: only warframe.market's list, which every platform reads.
  const props = { model: opts.console ? modelOf(live, [], []) : modelOf(live, opts.rows), live, mission: null, settings, go: () => {}, shortListings: [], liveAt: NOW, console: opts.console ?? false };
  effectRoot(() => (body = render(Home, { props } as never).body))();
  const html = body.replace(/<!--[\s\S]*?-->/g, "");
  const from = html.indexOf(`data-card="${key}"`);
  assert.ok(from > 0, "the card is drawn");
  return html.slice(html.indexOf(">", from) + 1, html.indexOf("</section>", from));
}

/** The words of one of Home's cards. */
const card = (key: "baro" | "varzia", live: Live, opts: Opts = {}): string => markup(key, live, opts).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

/** The row of a card that names `name`. */
function row(html: string, name: string): string {
  const found = html.match(/<li\b[\s\S]*?<\/li>/g)?.find((li) => li.includes(`>${name}<`));
  assert.ok(found, `${name} has a row`);
  return found;
}

// ---------------------------------------------------------------- Baro

test("Baro is here and his stock wasn't read: the card says so, and nothing of what's in it", () => {
  for (const live of [baroWith(), baroWith([])])
    for (const console of [false, true]) {
      const text = card("baro", live, { console });
      assert.match(text, /Here now/);
      assert.match(text, /His stock hasn't been read yet\./);
      assert.doesNotMatch(text, /Nothing|already|more/);
    }
});

test("Baro away: nothing is said of his stock", () => {
  const live = { ...none, baro: { activation: at(5), expiry: at(53), location: "Example Relay (Earth)" } } as Live;
  assert.doesNotMatch(card("baro", live), /stock/i);
});

test("mastered and then sold is told apart from held", () => {
  const marks = Object.fromEntries(baroStock(modelOf(baroWith([sold, held, mod, skin, fresh]))).map((s) => [s.name, s.mark]));
  assert.deepEqual(marks, { "New Gun": "mastery", "Sold Gun": "mastered", "Held Gun": "have", "Held Mod": "have", "Some Skin": null });
});

test("nothing left to get from Baro: said by mastery, not as things the player has", () => {
  const text = card("baro", baroWith([sold]));
  assert.doesNotMatch(text, /already|you have/);
  assert.match(text, /MyOrbiter finds nothing here to get for mastery, and no mod or arcane you're missing/);
  assert.match(text, /In his stock: 1 you've mastered\./);
  assert.match(card("baro", baroWith([sold, held, mod, skin])), /In his stock: 2 already yours, 1 you've mastered, 1 other \(cosmetics and the like\)\./);
});

test("something to get from Baro: the rest is counted for what it is", () => {
  const text = card("baro", baroWith([fresh, sold, held]));
  assert.match(text, /New Gun \+3,000 mastery/);
  assert.doesNotMatch(text, /nothing here/i);
  assert.match(text, /\+2 more: 1 already yours, 1 you've mastered\./);
});

// A weapon or warframe so new that the catalog doesn't list it: the one thing the player may need.
const newGun = { uniqueName: "/Lotus/StoreItems/Weapons/Tenno/LongGuns/ExampleNewGun/ExampleNewGun", item: "Example New Gun", ducats: 400, credits: 1 };
const newFrame = { uniqueName: "/Lotus/StoreItems/Powersuits/ExampleNew/ExampleNewFrame", item: "Example New Frame", ducats: 450, credits: 1 };
const NEW_GUN = "/Lotus/Weapons/Tenno/LongGuns/ExampleNewGun/ExampleNewGun";

test("a weapon or warframe the catalog doesn't list is marked as such, unless the read says it's held or mastered", () => {
  const marks = (rows: InventoryRow[]) => Object.fromEntries(baroStock(modelOf(baroWith([newGun, newFrame, skin, mod]), rows)).map((s) => [s.name, s.mark]));
  assert.deepEqual(marks(inventory), { "Example New Gun": "unlisted", "Example New Frame": "unlisted", "Some Skin": null, "Held Mod": "have" });
  assert.equal(marks([...inventory, inv(NEW_GUN, "Example New Gun", "weapon", 1)])["Example New Gun"], "have");
  assert.equal(marks([...inventory, inv(NEW_GUN, "Example New Gun", "weapon", 0, true)])["Example New Gun"], "mastered");
});

test("Baro brings a weapon the catalog doesn't list, with every mod of his held: it is named, and not counted as a cosmetic", () => {
  const text = card("baro", baroWith([newGun, mod, held, skin]));
  assert.match(text, /Example New Gun not in the catalog yet/);
  assert.doesNotMatch(text, /nothing here/i);
  assert.match(text, /\+3 more: 2 already yours, 1 other \(cosmetics and the like\)\./);
  assert.match(card("baro", baroWith([newFrame, mod])), /Example New Frame not in the catalog yet/);
});

// ---------------------------------------------------------------- Varzia

const vauban = (item: string) => ({ uniqueName: "/Lotus/StoreItems/Powersuits/Trapper/TrapperPrime", item, ducats: 3, credits: null });
const pack = (item: string) => ({ uniqueName: "/Lotus/StoreItems/Types/StoreItems/Packages/MegaPrimeVault/MPVVaubanPrimeSinglePack", item, ducats: 6, credits: null });
const relic = (n: number, item: string) => ({ uniqueName: `/Lotus/StoreItems/Types/Game/Projections/T${n}VoidProjectionAtlasVaubanVaultABronze`, item, ducats: null, credits: 1 });
const sigil = { uniqueName: "/Lotus/StoreItems/Upgrades/Skins/Sigils/ExampleSigil", item: "Example Sigil", ducats: null, credits: 5 };
const varziaWith = (resurgence: unknown[]): Live => ({ ...none, resurgence, resurgenceExpiry: at(200) }) as Live;
const ALWAYS = /always sells Lex, Braton, Burston and Fang Prime, and the Prime Legends packs, for Regal Aya/;

test("nothing needed from Varzia: said of this rotation only, with what she always sells", () => {
  const done = [inv("/Lotus/Powersuits/Trapper/TrapperPrime", "Vauban Prime", "frame", 1, true)];
  const text = card("varzia", varziaWith([vauban("Vauban Prime")]), { rows: done });
  assert.match(text, /Nothing you need this rotation/);
  assert.doesNotMatch(text, /every prime she has/);
  assert.match(text, ALWAYS);
});

test("primes needed from Varzia, or a console: what she always sells is named too", () => {
  const live = varziaWith([vauban("Vauban Prime")]);
  assert.match(card("varzia", live), /1 you need/);
  assert.match(card("varzia", live), ALWAYS);
  assert.match(card("varzia", live, { console: true }), ALWAYS);
});

test("Varzia has a prime the catalog doesn't list: it is named, and nothing is said to be not needed", () => {
  const done = [inv("/Lotus/Powersuits/Trapper/TrapperPrime", "Vauban Prime", "frame", 1, true)];
  const frame = { uniqueName: "/Lotus/StoreItems/Powersuits/ExampleNew/ExampleNewPrime", item: "Example New Prime", ducats: 3, credits: null };
  // The game's own file names a thing by its path: warframe.market's name for it comes first.
  const bow = { uniqueName: "/Lotus/StoreItems/Weapons/Tenno/Bows/SampleBow/SampleBowPrime", item: "Sample Bow Prime Weapon", ducats: 2, credits: null };
  const text = card("varzia", varziaWith([vauban("Vauban Prime"), frame, bow, relic(1, "Lith A5 Relic"), sigil]), { rows: done });
  assert.doesNotMatch(text, /Nothing you need|each prime in it is mastered/);
  assert.match(text, /2 not in the catalog yet/);
  assert.match(text, /Example New Prime whole for 3 Regal Aya not in the catalog yet/);
  assert.match(text, /Stand-in Bow Prime whole for 2 Regal Aya not in the catalog yet/);
  assert.doesNotMatch(text, /Sample Bow Prime Weapon|Sigil|Relic not in/);
  assert.match(text, ALWAYS);
  // Beside a prime the player needs, it is listed after it and not counted as needed.
  const both = card("varzia", varziaWith([vauban("Vauban Prime"), frame]));
  assert.match(both, /1 you need/);
  assert.match(both, /Vauban Prime .*Example New Prime whole for 3 Regal Aya not in the catalog yet/);
});

test("a prime the catalog doesn't list that the read says is held or mastered: nothing is asked of the player", () => {
  const frame = { uniqueName: "/Lotus/StoreItems/Powersuits/ExampleNew/ExampleNewPrime", item: "Example New Prime", ducats: 3, credits: null };
  const P = "/Lotus/Powersuits/ExampleNew/ExampleNewPrime";
  for (const row of [inv(P, "Example New Prime", "frame", 1), inv(P, "Example New Prime", "frame", 0, true)]) {
    const text = card("varzia", varziaWith([frame]), { rows: [row] });
    assert.match(text, /Nothing you need this rotation/);
    assert.doesNotMatch(text, /not in the catalog yet/);
  }
});

test("Varzia's stock came empty: nothing is said to be not needed", () => {
  for (const console of [false, true]) {
    const text = card("varzia", varziaWith([]), { console });
    assert.doesNotMatch(text, /Nothing you need|0 for Regal Aya/);
    assert.match(text, /isn't in the worldstate right now/);
  }
});

test("a console: her relics and names are the same from the game's own file as from the API", () => {
  const api = card("varzia", varziaWith([vauban("Vauban Prime"), pack("M P V Vauban Prime Single Pack"), relic(1, "Lith A5 Relic"), relic(4, "Axi F1 Relic"), sigil]), { console: true });
  const game = card("varzia", varziaWith([vauban("Trapper Prime"), pack("MPV Vauban Prime Single Pack"), relic(1, "T1 Void Projection Atlas Vauban Vault A Bronze"), relic(4, "T4 Void Projection Atlas Vauban Vault A Bronze"), sigil]), { console: true });
  assert.match(api, /2 for Regal Aya and 2 relics for Aya/, "a sigil for Aya is no relic");
  assert.equal(game, api);
  assert.doesNotMatch(game, /M ?P ?V |Trapper/);
});

// ---------------------------------------------------------------- Names in a narrow card

const newPrime = { uniqueName: "/Lotus/StoreItems/Weapons/Tenno/ExampleNewBladePrime", item: "Example New Blade Prime", ducats: 2, credits: null };

test("a name the catalog doesn't list is whole on hover: no hover card knows it, so it has a title", () => {
  const baro = markup("baro", baroWith([newGun, fresh]));
  assert.match(row(baro, "Example New Gun"), /<span [^>]*title="Example New Gun"[^>]*>Example New Gun</);
  const varzia = markup("varzia", varziaWith([vauban("Vauban Prime"), newPrime]));
  assert.match(row(varzia, "Example New Blade Prime"), /<b [^>]*title="Example New Blade Prime"[^>]*>Example New Blade Prime</);
  // A name the catalog lists has its hover card, and no second box over it.
  assert.doesNotMatch(row(baro, "New Gun"), /title="New Gun"/);
  assert.doesNotMatch(row(varzia, "Vauban Prime"), /title="Vauban Prime"/);
});

test("in a narrow card the long tag goes under such a name, which may take a second line; other rows stay as they are", () => {
  assert.match(row(markup("baro", baroWith([newGun])), "Example New Gun"), /^<li class="[^"]*\bunlisted\b/);
  assert.match(row(markup("varzia", varziaWith([newPrime])), "Example New Blade Prime"), /^<li class="[^"]*\bunlisted\b/);
  assert.doesNotMatch(row(markup("baro", baroWith([fresh])), "New Gun"), /^<li class="[^"]*\bunlisted\b/);
  assert.doesNotMatch(row(markup("varzia", varziaWith([vauban("Vauban Prime")])), "Vauban Prime"), /^<li class="[^"]*\bunlisted\b/);
  const css = readFileSync(new URL("../src/lib/tabs/Home.svelte", import.meta.url), "utf8");
  assert.match(css, /li\.unlisted \{ container-type: inline-size;/);
  const narrow = [...css.matchAll(/@container \(max-width: [\d.]+rem\) \{\n([\s\S]*?)\n  \}/g)].map((m) => m[1]);
  for (const [list, tag] of [["stock", "mk"], ["vz", "tag"]]) {
    const rules = narrow.find((r) => r.includes(`.${list} .unlisted`));
    assert.ok(rules, `.${list} has rules for a narrow row`);
    assert.match(rules, new RegExp(`\\.${list} \\.unlisted > \\.${tag} \\{[^}]*grid-row: 2;`));
    assert.match(rules, /white-space: normal;/);
    for (const line of rules.split("\n")) assert.match(line, /\.unlisted/, "only such a row changes");
  }
});
