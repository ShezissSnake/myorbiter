// What a new game update adds, from the day warframe.market lists it: new mods, a new arcane and a
// new Prime weapon, before the item catalog TennoScope carries lists them (named from their paths,
// as TennoScope names what its catalog lacks) and after. The market items are as warframe.market's
// item list gives them (Update 45: Sensate Rounds, Sensate Shot, Arcane Transposition, Rauta Prime).
// Nothing reaches the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildModel, marketNamesOf, type Model } from "../src/lib/core/model";
import { bulkPlan, kindOfItem, noDailyPriceYet, provenSpare, resolve, sellTargets, type BulkContext } from "../src/lib/core/bulk";
import { guardListing, spareNow, UNPLACED_PRIME } from "../src/lib/core/listGuard";
import { indexItems, type BookOrder, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { findDeals, watchlist } from "../src/lib/core/deals";
import { arcaneRows, inventoryRows, modRows, spareOf } from "../src/lib/core/views";
import { describe } from "../src/lib/core/describe";
import { spareRows, defaultSellChoices } from "../src/lib/core/spares";
import { taxEach } from "../src/lib/core/tradeTax";
import { defaultSparesRules } from "../src/lib/core/sparesRules";
import { defaultAdvice } from "../src/lib/backend";
import type { Bundle, CatalogItem, InventoryRow } from "../src/lib/core/types";

const NOW = Date.now();
const inv = (item_id: string, name: string, category: string, quantity: number, extra: Partial<InventoryRow> = {}): InventoryRow => ({
  item_id, name, category, quantity, mastered: false, image_name: null, rank: null, max_rank: null, ...extra,
});
const cat = (uniqueName: string, name: string, category: string, extra: Partial<CatalogItem> = {}) => ({ uniqueName, name, category, ...extra }) as CatalogItem;

const ROUNDS = "/Lotus/Upgrades/Mods/Rifle/WeaponTauDamageMod";
const SHOT = "/Lotus/Upgrades/Mods/Pistol/WeaponTauDamageMod";
const TRANS = "/Lotus/Upgrades/CosmeticEnhancers/Utility/ConvertHealthIntoEnergy";
const RAUTA = "/Lotus/Weapons/Tenno/LongGuns/PrimeRauta/PrimeRautaRifle";
const RAUTA_BARREL = "/Lotus/Weapons/Tenno/LongGuns/PrimeRauta/PrimeRautaBarrel";
const SERRATION = "/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod";
const LATO = "/Lotus/Weapons/Tenno/Pistol/LatoPrime";

const items: MarketItem[] = [
  { id: "rounds", slug: "sensate_rounds", gameRef: ROUNDS, name: "Sensate Rounds", maxRank: 5, subtypes: null, tags: ["mod", "uncommon", "primary"] },
  { id: "shot", slug: "sensate_shot", gameRef: SHOT, name: "Sensate Shot", maxRank: 5, subtypes: null, tags: ["mod", "uncommon", "secondary"] },
  { id: "trans", slug: "arcane_transposition", gameRef: TRANS, name: "Arcane Transposition", maxRank: 5, subtypes: null, tags: ["rare", "arcane_enhancement"] },
  { id: "rset", slug: "rauta_prime_set", gameRef: RAUTA, name: "Rauta Prime Set", maxRank: null, subtypes: null, tags: ["prime", "set", "weapon"] },
  { id: "rbarrel", slug: "rauta_prime_barrel", gameRef: RAUTA_BARREL, name: "Rauta Prime Barrel", maxRank: null, subtypes: null, tags: ["prime", "component", "weapon"] },
  { id: "ser", slug: "serration", gameRef: SERRATION, name: "Serration", maxRank: 10, subtypes: null, tags: ["mod", "rare"] },
];
const index = indexItems(items);
const names = marketNamesOf(items);

/** The catalog's entries for the new items, once it lists them. */
const newCatalog: CatalogItem[] = [
  cat(ROUNDS, "Sensate Rounds", "Mods", { maxRank: 5, rarity: "Uncommon", tradable: true }),
  cat(SHOT, "Sensate Shot", "Mods", { maxRank: 5, rarity: "Uncommon", tradable: true }),
  cat(TRANS, "Arcane Transposition", "Arcanes", { maxRank: 5, rarity: "Rare", tradable: true }),
];

type Opts = { known?: boolean; market?: boolean; prices?: boolean; inventory?: InventoryRow[] };
/**
 * `known`: the catalog lists the new items; `market`: the market list has been read (its names by
 * path go into the model); `prices`: the daily prices have the new items.
 */
function model({ known = false, market = true, prices = true, inventory }: Opts = {}): Model {
  const own = (made: string, name: string) => (known ? name : made);
  const rows = inventory ?? [
    inv(ROUNDS, own("Weapon Tau Damage Mod", "Sensate Rounds"), "mod", 4, { max_rank: 5 }),
    inv(SHOT, own("Weapon Tau Damage Mod", "Sensate Shot"), "mod", 3, { max_rank: 5 }),
    inv(LATO, "Lato Prime", "weapon", 1, { mastered: true }),
  ];
  const bundle = {
    observed_at: Math.floor(NOW / 1000) - 600,
    inventory: rows,
    catalog: [cat(SERRATION, "Serration", "Mods", { maxRank: 10, rarity: "Rare", tradable: true }), cat(LATO, "Lato Prime", "Secondary", { masterable: true }), ...(known ? newCatalog : [])],
    relics: [],
    prices: {
      prices: { Serration: 12, ...(prices ? { "Sensate Rounds": 20, "Sensate Shot": 15, "Arcane Transposition": 10 } : {}) },
      max_rank_prices: { Serration: 40, ...(prices ? { "Arcane Transposition": 100 } : {}) },
      trade_rate: { Serration: [5, 7, ""], ...(prices ? { "Sensate Rounds": [9, 7, ""], "Sensate Shot": [4, 7, ""], "Arcane Transposition": [5, 7, ""] } : {}) },
    },
  } as unknown as Bundle;
  return buildModel(bundle, undefined, null, null, null, null, null, null, market ? names : null);
}
const STATES: [string, Opts][] = [
  ["catalog lacks them, market list read", { known: false }],
  ["catalog lacks them, market list not read yet", { known: false, market: false }],
  ["catalog lists them", { known: true }],
];
const ctx = (m: Model) => ({ model: m, index, sell: defaultSellChoices(), advice: defaultAdvice(), now: NOW });
const transposition = (maxed: number, unranked = 0) => [
  inv(`${TRANS}#5`, "Convert Health Into Energy", "arcane", maxed, { rank: 5, max_rank: 5 }),
  ...(unranked ? [inv(TRANS, "Convert Health Into Energy", "arcane", unranked, { max_rank: 5 })] : []),
  inv(LATO, "Lato Prime", "weapon", 1, { mastered: true }),
];

test("a new mod is offered under the default rules, in every state, and with no trade rate yet", () => {
  for (const [state, o] of STATES) {
    for (const prices of [true, false]) {
      const m = model({ ...o, prices });
      const mods = sellTargets(m, defaultSparesRules(), defaultAdvice(), index, defaultSellChoices()).filter((t) => t.kind === "mod");
      const got = mods.map((t) => [resolve(index, t)?.name, t.rank, t.quantity]).sort();
      // A mod the catalog lists with no trade rate stays out under "only the ones that trade
      // daily", as before: only a new one (the catalog lacks it) isn't known to be slow.
      const want = o.known && !prices ? [] : [["Sensate Rounds", 0, 2], ["Sensate Shot", 0, 1]];
      assert.deepEqual(got, want, `${state}, ${prices ? "priced" : "no daily prices"}`);
    }
  }
});

test("a mod the catalog lacks takes warframe.market's name, rarity, price and trade rate", () => {
  const m = model();
  const rounds = modRows(m).find((r) => r.unique === ROUNDS)!;
  assert.equal(rounds.name, "Sensate Rounds");
  assert.equal(rounds.rarity, "Uncommon");
  assert.equal(rounds.price, 20);
  assert.equal(rounds.tradesPerDay, 9);
  const shown = inventoryRows(m).find((r) => r.unique === SHOT)!;
  assert.equal(shown.name, "Sensate Shot");
  assert.equal(shown.price, 15);
  // Not for a set or an imprint: those share their path with what they build.
  assert.equal(names.has(RAUTA), false);
  // The catalog's name wins over the market's once it lists the item.
  assert.equal(modRows(model({ known: true })).find((r) => r.unique === ROUNDS)!.name, "Sensate Rounds");
});

test("two new mods TennoScope names alike are two rows, each with its own spares", () => {
  for (const [state, o] of STATES) {
    const m = model(o);
    const rows = inventoryRows(m).filter((r) => r.kind === "mod");
    assert.deepEqual(rows.map((r) => [r.unique, r.quantity]).sort(), [[SHOT, 3], [ROUNDS, 4]].sort(), state);
    const spares = spareRows(m, index).filter((r) => r.kind === "mod");
    // Sell spares has one row per listing, by name: until the market list names them apart, the
    // two go as one row, their spares added up (2 + 1), never one mod's count for both.
    if (o.market === false) assert.deepEqual(spares.map((r) => [r.name, r.quantity, r.spare]), [["Weapon Tau Damage Mod", 7, 3]], state);
    else assert.deepEqual(spares.map((r) => [r.unique, r.spare]).sort(), [[SHOT, 1], [ROUNDS, 2]].sort(), state);
  }
});

test("a new arcane is found by its path: two spare maxed ones go automatically, the kept one never", () => {
  for (const [state, o] of STATES) {
    const c = ctx(model({ ...o, inventory: transposition(3) }));
    const trans = items.find((x) => x.id === "trans")!;
    const auto = guardListing(c, { item: trans, rank: 5, subtype: null, quantity: 2, platinum: 100 });
    assert.equal(auto.ok, true, `${state}: ${auto.ok ? "" : auto.why}`);
    const byHand = guardListing(c, { item: trans, rank: 5, subtype: null, quantity: 3, platinum: 100, manual: true });
    assert.equal(byHand.ok, false, `${state}: the kept maxed copy went by hand`);
    assert.match(!byHand.ok ? byHand.why : "", /Only 2 can go/);
    assert.equal(spareNow(c, trans, 5, null, [])?.free, 2, state);
  }
});

test("a new arcane on the deals watchlist is found on warframe.market by its path", () => {
  const me = { id: "me", platform: "pc", crossplay: true };
  const book: BookOrder[] = [{ id: "b2", type: "sell", platinum: 2, quantity: 1, rank: 0, subtype: null, visible: true, user: { id: "u2", ingameName: "ExampleSeller", status: "ingame", platform: "pc", crossplay: true } }];
  for (const [state, o] of STATES) {
    const m = model({ ...o, inventory: transposition(0, 2) });
    const watch = watchlist(m);
    assert.equal(watch.find((w) => w.kind === "arcane")?.unique, TRANS, state);
    const deals = findDeals(m, index, { arcane_transposition: book }, watch, me);
    assert.deepEqual(deals.map((d) => [d.name, d.price]), [["Arcane Transposition", 2]], state);
  }
});

test("with no daily price yet, no new listing follows the cheapest seller down; one you have is repriced as before", () => {
  const m = model({ prices: false });
  const rules = defaultSparesRules();
  const targets = sellTargets(m, rules, defaultAdvice(), index, defaultSellChoices());
  const order = (quantity: number, platinum: number): MyOrder => ({ id: "o1", itemId: "rounds", type: "sell", platinum, quantity, rank: 0, subtype: null, visible: true, updatedAt: null });
  const seller = (platinum: number): BookOrder => ({ id: `b${platinum}`, type: "sell", platinum, quantity: 1, rank: 0, subtype: null, visible: true, user: { id: `u${platinum}`, ingameName: "ExampleSeller", status: "ingame", platform: "pc", crossplay: true } });
  const bc = (orders: MyOrder[]): BulkContext => ({ model: m, index, orders, me: { id: "me", platform: "pc", crossplay: true }, books: { sensate_rounds: [seller(3)], sensate_shot: [seller(3)] }, minPrice: 1, minShare: 0.6, floors: {}, paused: {} });
  const fresh = bulkPlan(bc([]), rules, targets).filter((a) => a.type !== "skip" ? a.item.id === "rounds" : a.itemId === "rounds");
  assert.deepEqual(fresh.map((a) => a.type), ["skip"]);
  assert.match(fresh[0].why, /^No daily price yet/);
  const listed = bulkPlan(bc([order(2, 5)]), rules, targets).filter((a) => a.type !== "skip" && a.item.id === "rounds");
  assert.deepEqual(listed.map((a) => [a.type, a.type === "update" ? a.platinum : null]), [["update", 3]], "an existing listing still follows the cheapest seller in game");
  // A mod or arcane the catalog lists, with no daily price (an obscure one, or no prices table),
  // isn't held back: the plan goes on as before.
  const trans = items.find((x) => x.id === "trans")!;
  const rounds = items.find((x) => x.id === "rounds")!;
  assert.equal(noDailyPriceYet(m, "arcane", trans), true);
  const listedArcane = model({ known: true, prices: false, inventory: transposition(3) });
  assert.equal(noDailyPriceYet(listedArcane, "arcane", trans), false);
  assert.equal(noDailyPriceYet(model({ known: true, prices: false }), "mod", rounds), false);
  const arcaneTargets = sellTargets(listedArcane, rules, defaultAdvice(), index, defaultSellChoices()).filter((t) => t.kind === "arcane");
  assert.ok(arcaneTargets.length > 0, "the catalogued arcane's spares are offered");
  const arcanePlan = bulkPlan({ ...bc([]), model: listedArcane, books: { arcane_transposition: [{ ...seller(90), rank: 5 }] } }, rules, arcaneTargets);
  assert.ok(arcanePlan.length > 0 && arcanePlan.every((a) => !/^No daily price yet/.test(a.why)), JSON.stringify(arcanePlan.map((a) => a.why)));
  // With a daily price, a new listing goes up.
  const priced = model({ known: true });
  const plan = bulkPlan({ ...bc([]), model: priced }, rules, sellTargets(priced, rules, defaultAdvice(), index, defaultSellChoices()));
  assert.ok(plan.some((a) => a.type === "create" && a.item.id === "rounds"), "a priced new mod is listed");
});

test("by hand, a new Prime part MyOrbiter can't place is refused with words, not every copy allowed", () => {
  const m = model({ inventory: [inv(RAUTA_BARREL, "Prime Rauta Barrel", "prime_part", 3), inv(LATO, "Lato Prime", "weapon", 1, { mastered: true })] });
  const barrel = items.find((x) => x.id === "rbarrel")!;
  const c = ctx(m);
  const g = guardListing(c, { item: barrel, rank: null, subtype: null, quantity: 1, platinum: 20, manual: true });
  assert.equal(g.ok, false);
  assert.match(!g.ok ? g.why : "", /MyOrbiter can.t place this Prime item/);
  const now = spareNow(c, barrel, null, null, []);
  assert.deepEqual([now?.free, now?.kept], [0, UNPLACED_PRIME]);
  // Over what you hold, the count is still what's said.
  const over = guardListing(c, { item: barrel, rank: null, subtype: null, quantity: 4, platinum: 20, manual: true });
  assert.match(!over.ok ? over.why : "", /You hold 3/);
});

test("by hand, a Prime set the catalog lists goes as before, parts unknown: Kavasa Prime Kubrow Collar Set", () => {
  const KAVASA = "/Lotus/Types/Game/CatbrowPet/Collars/PrimeKavasaKubrowCollar";
  const set: MarketItem = { id: "kset", slug: "kavasa_prime_kubrow_collar_set", gameRef: KAVASA, name: "Kavasa Prime Kubrow Collar Set", maxRank: null, subtypes: null, tags: ["prime", "set"] };
  for (const listed of [true, false]) {
    const bundle = {
      observed_at: Math.floor(NOW / 1000) - 600,
      inventory: [inv(LATO, "Lato Prime", "weapon", 1, { mastered: true }), inv(SERRATION, "Serration", "mod", 2, { max_rank: 10 })],
      catalog: [cat(LATO, "Lato Prime", "Secondary", { masterable: true }), cat(SERRATION, "Serration", "Mods", { maxRank: 10, rarity: "Rare", tradable: true }), ...(listed ? [cat(KAVASA, "Kavasa Prime Kubrow Collar", "Misc", { isPrime: true })] : [])],
      relics: [],
      prices: { prices: {} },
    } as unknown as Bundle;
    const c = ctx(buildModel(bundle));
    // Nothing held counted (its parts unknown): the form counts nothing, as before.
    assert.equal(spareNow(c, set, null, null, []), null, listed ? "listed" : "not listed");
    const g = guardListing(c, { item: set, rank: null, subtype: null, quantity: 1, platinum: 40, manual: true });
    assert.equal(g.ok, true, `${listed ? "listed" : "not listed"}: ${g.ok ? "" : g.why}`);
  }
  // Its blueprint, held and counted: by hand up to what you hold once the catalog lists the collar;
  // refused with words while it doesn't.
  const bp: MarketItem = { id: "kbp", slug: "kavasa_prime_collar_blueprint", gameRef: `${KAVASA}Blueprint`, name: "Kavasa Prime Collar Blueprint", maxRank: null, subtypes: null, tags: ["prime", "blueprint"] };
  for (const listed of [true, false]) {
    const bundle = {
      observed_at: Math.floor(NOW / 1000) - 600,
      inventory: [inv(LATO, "Lato Prime", "weapon", 1, { mastered: true }), inv(`${KAVASA}Blueprint`, "Kavasa Prime Collar Blueprint", "prime_part", 2)],
      catalog: [cat(LATO, "Lato Prime", "Secondary", { masterable: true }), ...(listed ? [cat(KAVASA, "Kavasa Prime Kubrow Collar", "Misc", { isPrime: true })] : [])],
      relics: [],
      prices: { prices: {} },
    } as unknown as Bundle;
    const c = ctx(buildModel(bundle));
    const g = guardListing(c, { item: bp, rank: null, subtype: null, quantity: 2, platinum: 10, manual: true });
    if (listed) {
      assert.equal(g.ok, true, g.ok ? "" : g.why);
      assert.deepEqual([spareNow(c, bp, null, null, [])?.free, spareNow(c, bp, null, null, [])?.kept], [2, null]);
    } else {
      assert.match(!g.ok ? g.why : "", /MyOrbiter can.t place this Prime item/);
    }
  }
});

test("these already held: trade tax from the market's rarity, matching by path, the Prime set once the catalog lists it", () => {
  for (const [state, o] of STATES) {
    const m = model(o);
    const by = (id: string) => items.find((x) => x.id === id)!;
    assert.equal(taxEach(m, "mod", by("rounds"), 0), 4000, state);
    assert.equal(taxEach(m, "arcane", by("trans"), 5), 8000, state);
    assert.equal(resolve(index, { kind: "mod", cat: "mods", name: "Weapon Tau Damage Mod", unique: SHOT, rank: 0, quantity: 1, why: "" } as never)?.name, "Sensate Shot", state);
  }
  const parts = ["Blueprint", "Barrel", "Receiver", "Stock"];
  const rautaCatalog = cat(RAUTA, "Rauta Prime", "Primary", { masterable: true, isPrime: true, components: parts.map((p) => ({ uniqueName: `${RAUTA}${p}`, name: p, ducats: 45, itemCount: 1 })) } as Partial<CatalogItem>);
  const bundle = {
    observed_at: Math.floor(NOW / 1000) - 600,
    inventory: [...parts.map((p) => inv(`${RAUTA}${p}`, `Rauta Prime ${p}`, "prime_part", 2)), inv(RAUTA, "Rauta Prime", "weapon", 1, { mastered: true })],
    catalog: [rautaCatalog, cat(LATO, "Lato Prime", "Secondary", { masterable: true })],
    relics: [],
    prices: { prices: { "Rauta Prime Set": 60 } },
  } as unknown as Bundle;
  const m = buildModel(bundle);
  // A Prime part the catalog knows and you hold none of: "You hold 0", in the check and the form
  // alike, not the words for an item MyOrbiter can't place.
  const none = buildModel({ ...bundle, inventory: bundle.inventory.filter((r) => !r.item_id.endsWith("Barrel")) });
  const barrel = items.find((x) => x.id === "rbarrel")!;
  assert.deepEqual([spareNow(ctx(none), barrel, null, null, [])?.free, spareNow(ctx(none), barrel, null, null, [])?.kept], [0, null]);
  const g = guardListing(ctx(none), { item: barrel, rank: null, subtype: null, quantity: 1, platinum: 20, manual: true });
  assert.match(!g.ok ? g.why : "", /You hold 0/);
  const set = items.find((x) => x.id === "rset")!;
  assert.equal(kindOfItem(m, set), "set");
  assert.equal(provenSpare(ctx(m), "set", set, null, null)?.kept, "one set to build and master");
  assert.equal(taxEach(m, "set", set), 8000);
});

/** Rauta Prime as the catalog lists it: its parts under the paths it gives them. */
const RAUTA_PARTS = ["Blueprint", "Barrel", "Receiver", "Stock"];
const rautaListed = () => cat(RAUTA, "Rauta Prime", "Primary", { masterable: true, isPrime: true, components: RAUTA_PARTS.map((p) => ({ uniqueName: `${RAUTA}${p}`, name: p, ducats: 45, itemCount: 1 })) } as Partial<CatalogItem>);
const rautaModel = (inventory: InventoryRow[], catalog: CatalogItem[] = [rautaListed()]) =>
  buildModel({ observed_at: Math.floor(NOW / 1000) - 600, inventory: [inv(LATO, "Lato Prime", "weapon", 1, { mastered: true }), ...inventory], catalog: [cat(LATO, "Lato Prime", "Secondary", { masterable: true }), ...catalog], relics: [], prices: { prices: { "Rauta Prime Barrel": 10 }, trade_rate: { "Rauta Prime Barrel": [5, 7, ""] } } } as unknown as Bundle);

test("a held Prime part under a path the catalog doesn't list, named as a listed part, isn't let go by hand", () => {
  // warframe.market lists the barrel under a path the catalog doesn't have (a new update's), with
  // the name of the part the catalog lists under its own path: the copies held there can't be
  // placed, so neither the copy kept to build Rauta Prime nor any other goes by hand.
  const NEW_BARREL = "/Lotus/Weapons/Tenno/LongGuns/PrimeRauta/PrimeRautaBarrelNew";
  const barrel: MarketItem = { id: "nbarrel", slug: "rauta_prime_barrel", gameRef: NEW_BARREL, name: "Rauta Prime Barrel", maxRank: null, subtypes: null, tags: ["prime", "component", "weapon"] };
  const c = ctx(rautaModel([inv(NEW_BARREL, "Prime Rauta Barrel New", "prime_part", 3)]));
  for (const quantity of [1, 3]) {
    const g = guardListing({ ...c, index: indexItems([barrel]) }, { item: barrel, rank: null, subtype: null, quantity, platinum: 20, manual: true });
    assert.match(!g.ok ? g.why : "", /MyOrbiter can.t place this Prime item/, `${quantity} by hand`);
  }
  const auto = guardListing({ ...c, index: indexItems([barrel]) }, { item: barrel, rank: null, subtype: null, quantity: 1, platinum: 20 });
  assert.equal(auto.ok, false);
  const now = spareNow({ ...c, index: indexItems([barrel]) }, barrel, null, null, []);
  assert.deepEqual([now?.free, now?.kept], [0, UNPLACED_PRIME]);
  // Copies under the catalog's own path as well: the part rule counts them, as before.
  const both = { ...ctx(rautaModel([inv(NEW_BARREL, "Prime Rauta Barrel New", "prime_part", 1), inv(`${RAUTA}Barrel`, "Rauta Prime Barrel", "prime_part", 4)])), index: indexItems([barrel]) };
  const ok = guardListing(both, { item: barrel, rank: null, subtype: null, quantity: 3, platinum: 20, manual: true });
  assert.match(ok.ok ? ok.audit : ok.why, /kept: the copy to build Rauta Prime \(prime part rule\)/);
  assert.equal(guardListing(both, { item: barrel, rank: null, subtype: null, quantity: 4, platinum: 20, manual: true }).ok, false, "the copy kept to build never goes");
});

test("a new Prime blueprint whose path is a listed item's own blueprint path goes by hand up to what's held, as before", () => {
  const NEWP = "/Lotus/Weapons/Tenno/LongGuns/PrimeExample/PrimeExampleRifle";
  const bp: MarketItem = { id: "nbp", slug: "example_prime_blueprint", gameRef: `${NEWP}Blueprint`, name: "Example Prime Blueprint", maxRank: null, subtypes: null, tags: ["prime", "blueprint", "weapon"] };
  const m = rautaModel([inv(`${NEWP}Blueprint`, "Prime Example Rifle Blueprint", "prime_part", 2)], [cat(NEWP, "Example Prime", "Primary", { masterable: true, isPrime: true })]);
  const c = { ...ctx(m), index: indexItems([bp]) };
  const g = guardListing(c, { item: bp, rank: null, subtype: null, quantity: 2, platinum: 20, manual: true });
  assert.equal(g.ok, true, g.ok ? "" : g.why);
  assert.match(!guardListing(c, { item: bp, rank: null, subtype: null, quantity: 3, platinum: 20, manual: true }).ok ? (guardListing(c, { item: bp, rank: null, subtype: null, quantity: 3, platinum: 20, manual: true }) as { why: string }).why : "", /You hold 2/);
  assert.equal(guardListing(c, { item: bp, rank: null, subtype: null, quantity: 1, platinum: 20 }).ok, false, "nothing automatic: no keep rule");
});

/** A model of hand-made rows and catalog entries, with Lato Prime mastered so the inventory is trusted. */
const plainModel = (inventory: InventoryRow[], catalog: CatalogItem[], prices: object = {}, market: ReadonlyMap<string, never> | null = null) =>
  buildModel({ observed_at: Math.floor(NOW / 1000) - 600, inventory: [inv(LATO, "Lato Prime", "weapon", 1, { mastered: true }), ...inventory], catalog: [cat(LATO, "Lato Prime", "Secondary", { masterable: true }), ...catalog], relics: [], prices } as unknown as Bundle, undefined, null, null, null, null, null, null, market);

test("two new arcanes TennoScope names alike: each one's card shows its own copies", () => {
  // Before the market list is read, nothing gives them their names: both are "Example Thing".
  const A1 = "/Lotus/Upgrades/CosmeticEnhancers/Utility/ExampleThing";
  const A2 = "/Lotus/Upgrades/CosmeticEnhancers/Offensive/ExampleThing";
  const m = plainModel([inv(A1, "Example Thing", "arcane", 21, { max_rank: 5 }), inv(A2, "Example Thing", "arcane", 3, { max_rank: 5 })], []);
  assert.deepEqual(arcaneRows(m).map((r) => [r.unique, r.copies]).sort(), [[A1, 21], [A2, 3]].sort());
  for (const [path, copies] of [[A1, 21], [A2, 3]] as const) {
    const d = describe(m, "Example Thing", path);
    assert.equal(d?.kind === "arcane" ? d.row?.copies : null, copies, path);
  }
  // And two new mods alike: Sensate Rounds and Sensate Shot, before the market names them.
  const mods = model({ market: false });
  for (const [path, total] of [[ROUNDS, 4], [SHOT, 3]] as const) {
    const d = describe(mods, "Weapon Tau Damage Mod", path);
    assert.equal(d?.kind === "mod" ? d.row?.total : null, total, path);
  }
});

test("the page's spare count finds a mod by warframe.market's path, renamed or not", () => {
  // A hotfix renamed Caustic Trigger: the catalog still has the old name, warframe.market the new
  // one, both under the same path.
  const P = "/Lotus/Upgrades/Mods/Rifle/CorrosiveFireRateRifleMod";
  const it: MarketItem = { id: "ci", slug: "caustic_trigger", gameRef: P, name: "Caustic Induction", maxRank: 3, subtypes: null, tags: ["mod", "rare"] };
  const m = plainModel([inv(P, "Caustic Trigger", "mod", 5, { max_rank: 3 })], [cat(P, "Caustic Trigger", "Mods", { maxRank: 3, rarity: "Rare", tradable: true })]);
  assert.deepEqual(spareOf(m, it.name, it.tags, null, it.gameRef), { rank: 0, quantity: 3 });
  assert.equal(provenSpare(ctx(m), "mod", it, 0, null)?.spare, 3, "the last check counts the same");
  // A new arcane, by its path: the market's name isn't the inventory's yet.
  const trans = items.find((x) => x.id === "trans")!;
  const a = model({ market: false, inventory: transposition(3) });
  assert.deepEqual(spareOf(a, trans.name, trans.tags, null, trans.gameRef), { rank: 5, quantity: 2 });
});

test("a mod the catalog lists under two paths with one name: its copies counted once, under the market's path", () => {
  const P1 = "/Lotus/Upgrades/Mods/Rifle/ExampleMod";
  const P2 = "/Lotus/Upgrades/Mods/PvPMods/Rifle/ExampleMod";
  const it: MarketItem = { id: "ex", slug: "example_mod", gameRef: P1, name: "Example Mod", maxRank: 5, subtypes: null, tags: ["mod", "rare"] };
  const idx = indexItems([it]);
  const catalog = [cat(P1, "Example Mod", "Mods", { maxRank: 5, tradable: true }), cat(P2, "Example Mod", "Mods", { maxRank: 5, tradable: true })];
  const prices = { prices: { "Example Mod": 20 }, trade_rate: { "Example Mod": [5, 7, ""] } };
  const seller: BookOrder = { id: "b", type: "sell", platinum: 25, quantity: 1, rank: 0, subtype: null, visible: true, user: { id: "u", ingameName: "ExampleSeller", status: "ingame", platform: "pc", crossplay: true } };
  const rules = defaultSparesRules();
  // [held under the market's path, held under the other, what may go]
  for (const [n1, n2, spare] of [[3, 3, 1], [2, 4, 0], [0, 4, 2]] as const) {
    const held = [...(n1 ? [inv(P1, "Example Mod", "mod", n1, { max_rank: 5 })] : []), inv(P2, "Example Mod", "mod", n2, { max_rank: 5 })];
    const m = plainModel(held, catalog, prices);
    const c = { ...ctx(m), index: idx };
    const label = `${n1} + ${n2}`;
    const guard = spareNow(c, it, 0, null, [])?.free;
    assert.equal(guard, spare, `${label}: the last check`);
    const rows = spareRows(m, idx).filter((r) => r.kind === "mod");
    assert.deepEqual(rows.map((r) => [r.name, r.quantity, r.spare]), [["Example Mod", n1 + n2, spare]], `${label}: Sell spares`);
    const targets = sellTargets(m, rules, defaultAdvice(), idx, defaultSellChoices()).filter((t) => t.kind === "mod");
    assert.equal(targets.reduce((n, t) => n + t.quantity, 0), spare, `${label}: the spares plan`);
    const plan = bulkPlan({ model: m, index: idx, orders: [], me: { id: "me", platform: "pc", crossplay: true }, books: { example_mod: [seller] }, minPrice: 1, minShare: 0.6, floors: {}, paused: {} }, rules, targets);
    const made = plan.filter((x) => x.type === "create");
    assert.deepEqual(made.map((x) => x.type === "create" ? x.quantity : 0), spare ? [spare] : [], `${label}: the plan`);
    for (const x of made) if (x.type === "create") assert.equal(guardListing(c, { item: it, rank: 0, subtype: null, quantity: x.quantity, platinum: x.platinum }).ok, true, `${label}: the check lets the plan's listing go`);
    // The page's count finds the same row.
    assert.equal(spareOf(m, it.name, it.tags, null, it.gameRef)?.quantity, spare, `${label}: the page's count`);
  }
});

test("a listed Prime item's blueprint under an odd path: placed by the recipe data, kept until its item is built", () => {
  // warframe.market's path for the blueprint is neither the item's path + "Blueprint" nor a
  // component the catalog lists, and its name isn't the catalog's.
  const ITEM = "/Lotus/Types/Game/CatbrowPet/Collars/PrimeExampleCollar";
  const BP = "/Lotus/Types/Recipes/Collars/PrimeExampleCollarRecipe";
  const DUAL = "/Lotus/Types/Game/CatbrowPet/Collars/PrimeExampleDoubleCollar";
  const bp: MarketItem = { id: "xbp", slug: "example_prime_collar_blueprint", gameRef: BP, name: "Example Prime Collar Blueprint", maxRank: null, subtypes: null, tags: ["prime", "blueprint"] };
  const recipes = (extra: Record<string, { c: number; i: [string, number][] }> = {}) => ({ checkedAt: 0, recipes: { [ITEM]: { c: 0, i: [[BP, 1]] as [string, number][] }, ...extra }, names: {} });
  const run = (o: { recipes: ReturnType<typeof recipes> | null; owned?: boolean; dual?: boolean }) => {
    const m = buildModel({
      observed_at: Math.floor(NOW / 1000) - 600,
      inventory: [inv(LATO, "Lato Prime", "weapon", 1, { mastered: true }), inv(BP, "Prime Example Collar Recipe", "prime_part", 2), ...(o.owned ? [inv(ITEM, "Example Prime Collar", "gear", 1)] : [])],
      catalog: [cat(LATO, "Lato Prime", "Secondary", { masterable: true }), cat(ITEM, "Example Prime Kubrow Collar", "Misc", { isPrime: true }), ...(o.dual ? [cat(DUAL, "Example Prime Double Collar", "Misc", { isPrime: true })] : [])],
      relics: [],
      prices: { prices: {} },
    } as unknown as Bundle, undefined, null, null, null, o.recipes);
    const c = { ...ctx(m), index: indexItems([bp]) };
    const by = (quantity: number) => guardListing(c, { item: bp, rank: null, subtype: null, quantity, platinum: 10, manual: true });
    return { by, now: spareNow(c, bp, null, null, []), auto: guardListing(c, { item: bp, rank: null, subtype: null, quantity: 1, platinum: 10 }) };
  };
  const why = (g: ReturnType<typeof guardListing>) => (g.ok ? "" : g.why);
  // No recipe data (not read yet): refused, as before.
  for (const owned of [false, true]) assert.match(why(run({ recipes: null, owned }).by(1)), /MyOrbiter can.t place this Prime item/);
  // The collar not built yet: kept to build it, in the check and the form alike.
  const unbuilt = run({ recipes: recipes() });
  assert.match(why(unbuilt.by(1)), /It is kept to build Example Prime Kubrow Collar, which you don't have yet/);
  assert.deepEqual([unbuilt.now?.free, unbuilt.now?.kept], [0, "it is kept to build Example Prime Kubrow Collar, which you don't have yet"]);
  // Built: by hand up to what you hold.
  const built = run({ recipes: recipes(), owned: true });
  assert.equal(built.by(2).ok, true, why(built.by(2)));
  assert.match(why(built.by(3)), /You hold 2/);
  assert.deepEqual([built.now?.free, built.now?.kept], [2, null]);
  assert.equal(built.auto.ok, false, "nothing automatic: no keep rule");
  // Built, but something you don't have yet is built from the collar: kept for that.
  const more = run({ recipes: recipes({ [DUAL]: { c: 0, i: [[ITEM, 2]] } }), owned: true, dual: true });
  assert.match(why(more.by(1)), /kept to build Example Prime Double Collar/);
});
