// What the app says of a prime part's copies, and of the relics that hold them: why a copy is kept,
// what it is kept for, its ducats, the fissures a relic opens in and what a crack of it averages.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel, type Model } from "../src/lib/core/model";
import * as model from "../src/lib/core/model";
import { partRows, relicRows, saveForSets, setRows, squadRelics } from "../src/lib/core/views";
import { partNeed, scoreCards } from "../src/lib/core/pick";
import { markWords, rewardMarks } from "../src/lib/core/rewardNeed";
import { crackableFirst, crackableIn, crackableNow, noFissureTitle, openEras, wishItem, wishlistEras } from "../src/lib/core/wishlist";
import { wishlistNews } from "../src/lib/core/worldOnce";
import { sellTargets } from "../src/lib/core/bulk";
import { defaultSparesRules } from "../src/lib/core/sparesRules";
import type { Bundle, CatalogItem, Fissure, InventoryRow, Live } from "../src/lib/core/types";

const inv = (item_id: string, name: string, category: string, quantity: number, extra: Partial<InventoryRow> = {}): InventoryRow => ({
  item_id, name, category, quantity, mastered: false, image_name: null, rank: null, max_rank: null, ...extra,
});
const prime = (id: string, name: string, parts: [string, number][], extra: Partial<CatalogItem> = {}) => ({
  uniqueName: `/W/${id}`, name, category: "Secondary", masterable: true, isPrime: true,
  components: parts.map(([part, ducats]) => ({ uniqueName: `/W/${id}${part}`, name: part, ducats, itemCount: 1 })), ...extra,
}) as CatalogItem;
const VASTO = prime("VastoPrime", "Vasto Prime", [["Blueprint", 15], ["Barrel", 25], ["Receiver", 45]]);
const AKVASTO = prime("AkvastoPrime", "Akvasto Prime", [["Blueprint", 15], ["Link", 15]]);
AKVASTO.components!.push({ uniqueName: "/W/VastoPrime", name: "Vasto Prime", itemCount: 2 } as never);
const ASH = prime("AshPrime", "Ash Prime", [["Blueprint", 45], ["Systems", 15]]);

interface With { foundry?: Record<string, number>; prices?: Record<string, number>; relics?: Bundle["relics"]; live?: Partial<Live> }
const modelOf = (inventory: InventoryRow[], catalog: CatalogItem[], w: With = {}): Model =>
  buildModel(
    { observed_at: 1_700_000_000, inventory, catalog, relics: w.relics ?? [], prices: { prices: w.prices ?? {}, max_rank_prices: {} } } as Bundle,
    (w.live ?? {}) as Live,
    w.foundry ?? {},
  );
const part = (id: string, name: string, n: number) => inv(`/W/${id}`, name, "prime_part", n);
const rowOf = (m: Model, name: string, save = false) => partRows(m, save ? saveForSets({ saveForSets: true }, 0.1) : null).find((r) => r.name === name)!;
const source = (f: string) => readFileSync(new URL(`../src/lib/${f}`, import.meta.url), "utf8");
const words = () => import("../src/lib/core/keptWords");

// ---- ducats

test("Boar Prime and Fang Prime Blueprints give 25 ducats, whatever the item list still says", () => {
  const m = modelOf([], [prime("BoarPrime", "Boar Prime", [["Blueprint", 15], ["Barrel", 45]]), prime("FangPrime", "Fang Prime", [["Blueprint", 15], ["Blade", 45]])]);
  assert.equal(m.partByName.get("Boar Prime Blueprint")![0].ducats, 25);
  assert.equal(m.partByName.get("Fang Prime Blueprint")![0].ducats, 25);
  assert.equal(m.partByName.get("Boar Prime Barrel")![0].ducats, 45, "its other parts stay as listed");
});

// ---- why a copy is kept

const LITH = [{ uniqueName: "/Relic/A1Bronze", name: "Lith A1 Intact", vaulted: false, drops: [{ location: "Void", chance: 1 }], rewards: [{ name: "Ash Prime Blueprint", rarity: "Rare", chance: 2 }] }] as unknown as Bundle["relics"];
const saving = (n: number) =>
  modelOf([inv("/W/AshPrime", "Ash Prime", "frame", 0, { mastered: true }), part("AshPrimeSystems", "Ash Prime Systems", n)], [ASH], {
    relics: LITH, prices: { "Ash Prime Set": 80, "Ash Prime Blueprint": 10, "Ash Prime Systems": 10 },
  });

test("a mastered item's copy saved for its set isn't called spare", async () => {
  const { copiesLine } = await words();
  const one = rowOf(saving(1), "Ash Prime Systems", true);
  assert.deepEqual([one.forSet, one.spare], [1, 0]);
  assert.equal(copiesLine(one), "Ash Prime is mastered, 1 saved for its set");
  assert.equal(copiesLine(rowOf(saving(3), "Ash Prime Systems", true)), "Ash Prime is mastered, 1 saved for its set: the rest are spare");
});

test("every copy is spare once the item is mastered, built or in the Foundry, and nothing waits for a set", async () => {
  const { copiesLine } = await words();
  const systems = part("AshPrimeSystems", "Ash Prime Systems", 2);
  const line = (rows: InventoryRow[], foundry = {}) => copiesLine(rowOf(modelOf([systems, ...rows], [ASH], { foundry }), "Ash Prime Systems"));
  assert.equal(line([inv("/W/AshPrime", "Ash Prime", "frame", 1, { mastered: true })]), "Ash Prime is mastered: every copy is spare");
  assert.equal(line([inv("/W/AshPrime", "Ash Prime", "frame", 1)]), "Ash Prime is built: every copy is spare");
  assert.equal(line([], { "/W/AshPrimeBlueprint": 1 }), "Ash Prime is in your Foundry: every copy is spare", "not built yet, or waiting to be claimed");
});

test("an item neither built nor mastered whose part is in the Foundry isn't called built, nor the part still being crafted", async () => {
  const { copiesLine } = await words();
  const r = rowOf(modelOf([part("AshPrimeSystems", "Ash Prime Systems", 1)], [ASH], { foundry: { "/W/AshPrimeSystems": 1 } }), "Ash Prime Systems");
  assert.deepEqual([r.keep, r.spare, r.parentOwned, r.parentMastered], [0, 1, false, false]);
  // The Foundry's count holds a finished build waiting to be claimed too.
  assert.equal(copiesLine(r), "What Ash Prime needs of it is in your Foundry: every copy is spare");
  const rules = defaultSparesRules();
  rules.prime.sellAs = "parts";
  const m = modelOf([part("AshPrimeSystems", "Ash Prime Systems", 1)], [ASH], { foundry: { "/W/AshPrimeSystems": 1 } });
  const plan = sellTargets(m, rules, { platPerDucat: 0, minPlat: 0 } as never).find((t) => t.name === "Ash Prime Systems");
  assert.equal(plan!.why, "1 held, what Ash Prime needs of it is in your Foundry");
});

test("a copy kept to build says so, and names the Ak weapon it is for", async () => {
  const { copiesLine, keptTitle } = await words();
  const own = rowOf(modelOf([part("AshPrimeSystems", "Ash Prime Systems", 2)], [ASH]), "Ash Prime Systems");
  assert.equal(copiesLine(own), "1 kept to build Ash Prime");
  assert.equal(keptTitle(own), "Held back to build Ash Prime, which you haven't built or mastered");
  const m = modelOf([inv("/W/VastoPrime", "Vasto Prime", "weapon", 1, { mastered: true }), part("VastoPrimeBarrel", "Vasto Prime Barrel", 2)], [VASTO, AKVASTO]);
  const ak = rowOf(m, "Vasto Prime Barrel");
  assert.equal(copiesLine(ak), "1 kept to build Vasto Prime for Akvasto Prime");
  assert.equal(keptTitle(ak), "Held back to build Vasto Prime for Akvasto Prime, which you haven't built or mastered");
  // Sell spares' plan says the same of the same part.
  const rules = defaultSparesRules();
  rules.prime.sellAs = "parts";
  const plan = sellTargets(m, rules, { platPerDucat: 0, minPlat: 0 } as never).find((t) => t.name === "Vasto Prime Barrel");
  assert.match(plan!.why, /1 kept to build Vasto Prime for Akvasto Prime/);
});

test("while the pistol is still to build too, a kept part names it and the Ak weapon", async () => {
  const { copiesLine, keptTitle } = await words();
  const row = (n: number, more: InventoryRow[] = []) => rowOf(modelOf([part("VastoPrimeBarrel", "Vasto Prime Barrel", n), ...more], [VASTO, AKVASTO]), "Vasto Prime Barrel");
  assert.equal(copiesLine(row(1)), "1 kept to build Vasto Prime and then Akvasto Prime");
  assert.equal(copiesLine(row(3)), "2 kept to build Vasto Prime and then Akvasto Prime");
  assert.equal(keptTitle(row(1)), "Held back to build Vasto Prime and then Akvasto Prime, which you haven't built or mastered");
  // Built, not mastered yet: the kept copy is for the second Vasto Prime only.
  assert.equal(copiesLine(row(1, [inv("/W/VastoPrime", "Vasto Prime", "weapon", 1)])), "1 kept to build Vasto Prime for Akvasto Prime");
});

test("a mastered prime's set kept for an Ak weapon names it; with none kept, nothing is said to be", async () => {
  const { masteredSetTitle } = await words();
  const sets = ["Blueprint", "Barrel", "Receiver"].map((p) => part(`VastoPrime${p}`, `Vasto Prime ${p}`, 2));
  const row = (more: InventoryRow[]) => setRows(modelOf([inv("/W/VastoPrime", "Vasto Prime", "weapon", 1, { mastered: true }), ...sets, ...more], [VASTO, AKVASTO])).find((r) => r.name === "Vasto Prime")!;
  const kept = row([]);
  assert.deepEqual([kept.completeSets, kept.sellable, kept.keptFor], [2, 1, "Akvasto Prime"]);
  assert.equal(masteredSetTitle(kept, true), "You've mastered it: 1 set is kept to build it again for Akvasto Prime");
  assert.equal(masteredSetTitle(kept, false), "You've mastered it, but Akvasto Prime still needs it", "Keep one to build is off");
  assert.equal(masteredSetTitle({ ...kept, completeSets: 0, sellable: 0, keptForBuild: false }, true), "You've mastered it, but Akvasto Prime still needs it", "no whole set yet");
  assert.equal(masteredSetTitle(row([inv("/W/AkvastoPrime", "Akvasto Prime", "weapon", 1)]), true), "You've mastered it: nothing to keep a set back for");
});

// ---- what a needed part is for

test("a second copy of a pistol's part is needed for the Ak weapon, the first for the pistol", () => {
  const need = (n: number) => partNeed(modelOf(n ? [part("VastoPrimeBarrel", "Vasto Prime Barrel", n)] : [], [VASTO, AKVASTO]), "Vasto Prime Barrel");
  assert.deepEqual([need(0)!.item, need(0)!.have, need(0)!.needed], ["Vasto Prime", 0, 1]);
  assert.deepEqual([need(1)!.item, need(1)!.have, need(1)!.needed], ["Akvasto Prime", 1, 2]);
  assert.equal(need(2), null);
  const m = modelOf([part("VastoPrimeBarrel", "Vasto Prime Barrel", 1)], [VASTO, AKVASTO]);
  assert.ok(scoreCards(m, ["Vasto Prime Barrel"])[0].reasons.includes("needed for Akvasto Prime"));
  const [w] = markWords(rewardMarks(m, { name: "Vasto Prime Barrel" }, []));
  assert.equal(w.text, "need · Akvasto Prime");
  assert.match(w.why, /^A part for Akvasto Prime, .*\(1 of 2\)\.$/);
});

// ---- Vanguard relics

const PROTEA = prime("ProteaPrime", "Protea Prime", [["Blueprint", 100]], { category: "Warframes" });
const VANGUARD = [{ uniqueName: "/Relic/T4VanguardVaultABronze", name: "Vanguard C1 Intact", vaulted: true, drops: [], rewards: [{ name: "Protea Prime Blueprint", rarity: "Rare", chance: 2 }] }] as unknown as Bundle["relics"];
const fissure = (tier: string): Fissure => ({ id: tier, tier, expiry: "2099-01-01T00:00:00.000Z", activation: "2020-01-01T00:00:00.000Z", node: "Hepit (Void)", missionType: "Capture", enemy: "Orokin", isStorm: false, isHard: false }) as unknown as Fissure;

test("a Vanguard relic opens in an Axi fissure: the wishlist, its notification and Planner's words", () => {
  const { fissureEra } = model as unknown as { fissureEra(relic: string): string };
  assert.deepEqual(["Vanguard C1", "Vanguard", "Axi A1", "Requiem IV"].map(fissureEra), ["Axi", "Axi", "Axi", "Requiem"]);
  const axi = openEras([fissure("Axi")]);
  assert.equal(crackableIn("Vanguard", axi), true);
  assert.equal(crackableIn("Vanguard", openEras([fissure("Lith")])), false);
  assert.doesNotMatch(noFissureTitle("Vanguard"), /Vanguard/);
  assert.match(noFissureTitle("Vanguard"), /^No Axi fissure is open/);

  const m = modelOf([inv("/Relic/T4VanguardVaultABronze", "Vanguard C1 Intact", "relic", 1)], [PROTEA], { relics: VANGUARD });
  const w = wishItem(m, "/W/ProteaPrime")!;
  assert.deepEqual(crackableNow(w, axi), ["Vanguard C1"], "the relic keeps its own name");
  assert.equal(crackableFirst([w], axi).length, 1);
  const eras = wishlistEras(m, ["/W/ProteaPrime"]);
  assert.deepEqual([...eras.keys()], ["Axi"]);
  const news = wishlistNews(new Set(), [fissure("Axi")], Date.now(), true, eras);
  assert.deepEqual(news.fresh, ["Axi"], "announced once, as the Axi fissure it is");
});

test("the pages ask which fissure a relic opens in, not its name", () => {
  for (const f of ["tabs/Planner.svelte", "tabs/Home.svelte", "tabs/Relics.svelte"]) assert.match(source(f), /fissureEra\(/, f);
  assert.match(source("tabs/Wishlist.svelte"), /crackableIn\(r\.era, open\)/);
});

// ---- a crack's average

test("a relic averages the same on Current fissure and Relics, at every refinement and rate", () => {
  const chances: Record<string, [string, number][]> = {
    Intact: [["Bronze", 25.33], ["", 2]], Exceptional: [["Silver", 23.33], ["", 4]], Flawless: [["Gold", 20], ["", 6]], Radiant: [["Platinum", 16.67], ["", 10]],
  };
  const relics = Object.entries(chances).map(([ref, [[suffix, common], [, rare]]]) => ({
    uniqueName: `/Relic/A24${suffix}`, name: `Axi A24 ${ref}`, vaulted: false, drops: [],
    rewards: [{ name: "Vasto Prime Receiver", rarity: "Common", chance: common }, { name: "Ash Prime Blueprint", rarity: "Rare", chance: rare }],
  })) as unknown as Bundle["relics"];
  // 4p each, and 45 ducats at 0.1p is 4.5p: worth more as ducats.
  const m = modelOf([], [VASTO, ASH], { relics, prices: { "Vasto Prime Receiver": 4, "Ash Prime Blueprint": 4 } });
  for (const rate of [0, 0.1, 0.2]) {
    const row = relicRows(m, { includeUnowned: true, platPerDucat: rate })[0];
    const here = squadRelics(m, relics.map((r) => r.uniqueName), rate);
    assert.deepEqual(here.map((r) => r.ev), (["Intact", "Exceptional", "Flawless", "Radiant"] as const).map((f) => row.byRefinement[f]!.ev), `at ${rate}p a ducat`);
  }
  assert.notEqual(squadRelics(m, ["/Relic/A24Bronze"], 0.2)[0].ev, squadRelics(m, ["/Relic/A24Bronze"], 0)[0].ev);
  assert.match(source("../App.svelte"), /\{#snippet pMission\(\)\}.*platPerDucat=\{settings\.advice\.platPerDucat\}/, "Current fissure is given the player's rate");
});

// ---- words on the pages

test("Prime parts shows Spare on mastered items too, and doesn't call them all safe to sell", () => {
  const src = source("tabs/Parts.svelte");
  assert.doesNotMatch(src, /spareMatters|safe to sell/);
});

test("what is kept back to build isn't said to be for mastering it: it can be for an Ak weapon", () => {
  assert.doesNotMatch(source("tabs/Sets.svelte"), /kept back to build and master/);
  assert.match(source("tabs/Sets.svelte"), /kept to build\{#if r\.keptFor && r\.keptFor !== r\.name\} \{buildsWhat\(/, "a set's card names what Prime parts names");
  assert.doesNotMatch(source("tabs/Guide.svelte"), /still build and master it/);
  assert.doesNotMatch(source("help/collection.ts"), /holds back sets of what you haven't built or mastered yet/);
});

test("Varzia's relics cost Aya, not Regal Aya", () => {
  assert.match(source("tabs/Relics.svelte"), /"Relics Varzia sells this rotation \(Prime Resurgence\), for 1 Aya each"/);
});

test("the Vaulted and Farmable marks on a relic speak of the relic", () => {
  assert.match(source("ui/Avail.svelte"), /It drops in missions now/);
  assert.doesNotMatch(source("ui/Avail.svelte"), /no trader sells it/, "not known before the traders' stock is read");
  for (const [f, mark] of [["tabs/Relics.svelte", "r.kind"], ["tabs/Planner.svelte", "r.kind"], ["tabs/InMission.svelte", "r.status"], ["HoverCard.svelte", "d.relicKind"]] as const) {
    assert.ok(source(f).includes(`<Avail relic v={${mark}}`), f);
    assert.ok(!source(f).includes(`<Avail v={${mark}}`), `${f}: a relic's mark with a part's words`);
  }
  // The relics listed for a searched part none of yours drop: the only mark there on the item itself is Varzia's.
  assert.deepEqual([...source("tabs/Relics.svelte").matchAll(/<Avail (?!relic )[^>]*>/g)].map((x) => x[0]), ['<Avail v="resurgence" />']);
});

test("the demo's Varzia sells the primes by their own paths, so every part of theirs counts as hers", () => {
  const read = (f: string) => JSON.parse(readFileSync(new URL(`../demo/${f}`, import.meta.url), "utf8"));
  const catalog = new Set((read("dev-bundle.json").catalog as CatalogItem[]).map((c) => c.uniqueName));
  const stock = read("dev-worldstate.json").vaultTrader.inventory as { uniqueName: string; item: string }[];
  for (const s of stock.filter((x) => / Prime$/.test(x.item))) assert.ok(catalog.has(model.normaliseStoreUnique(s.uniqueName)), `${s.item}: ${s.uniqueName}`);
});
