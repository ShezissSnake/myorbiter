// Sell spares, which relics may go: relics worth more cracked too, and three groups (the newest
// Prime release, vaulted relics, relics that drop a part still needed), each "sell these too".
// Each choice is followed by what the plan starts from (spareRows, sellTargets), what it then does
// (bulkPlan), the last check before a listing (listGuard) and the repricer's crack floor, and the
// usual choices are held to the plan as it was before the choices existed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel, type Model } from "../src/lib/core/model";
import { bulkPlan, catOfTarget, planSignature, provenSpare, sellTargets, type BulkContext, type SellTarget } from "../src/lib/core/bulk";
import { guardListing } from "../src/lib/core/listGuard";
// A repricing pass with warframe.market stood in for (its hooks reset the store before each test).
import * as pass from "./support/pass";
import { indexItems, type MarketItem } from "../src/lib/core/market";
import { defaultRelicChoices, defaultSellChoices, listNames, newestPrimeRelease, relicChoicesIn, relicChoicesOf, relicsYouNeed, spareRows, type RelicChoices, type SpareRow } from "../src/lib/core/spares";
import { defaultSparesRules, isUsual, SPARE_CATEGORIES, sparesSettingsOf, summaryOf, type SparesRules } from "../src/lib/core/sparesRules";
import type { Bundle, InventoryRow } from "../src/lib/core/types";

const inv = (item_id: string, name: string, category: string, quantity: number, extra: Partial<InventoryRow> = {}): InventoryRow => ({
  item_id, name, category, quantity, mastered: false, image_name: null, rank: null, max_rank: null, ...extra,
});
const RHINO = "/Lotus/Powersuits/Rhino/RhinoPrime";
const CITRINE = "/Lotus/Powersuits/Citrine/CitrinePrime";
const STEFLOS = "/Lotus/Weapons/Steflos/SteflosPrime";
const mastered = (unique: string, name: string) => inv(unique, name, "warframe", 1, { mastered: true });
const sell = defaultSellChoices();
const advice = { platPerDucat: 0, minPlat: 0, slowBelow: 1, squad: 1 };

/**
 * An invented account with three relics, five of each:
 * - Lith K1 drops Rhino Prime Systems (300p): a crack is worth 6p, the relic sells for 3p;
 * - Axi C1 drops Citrine Prime Neuroptics (100p), of the newest Prime release: 2p a crack, 5p sold;
 * - Meso R2 is vaulted and drops Rhino Prime Chassis (100p): 2p a crack, 5p sold.
 * Rhino Prime is mastered; Citrine Prime too unless `citrineBuilt` is false.
 */
function world(o: { citrineBuilt?: boolean; k1Price?: number | null; systemsPrice?: number | null; varzia?: string[]; baro?: string[]; requiem?: boolean; extraRelics?: Bundle["relics"] } = {}): Model {
  const prices: Record<string, number> = { "Rhino Prime Chassis Blueprint": 100, "Citrine Prime Neuroptics Blueprint": 100, "Axi C1 Relic": 5, "Meso R2 Relic": 5, "Requiem I Relic": 5 };
  if (o.systemsPrice !== null) prices["Rhino Prime Systems Blueprint"] = o.systemsPrice ?? 300;
  if (o.k1Price !== null) prices["Lith K1 Relic"] = o.k1Price ?? 3;
  const reward = (name: string) => [{ name, rarity: "Rare", chance: 2 }, { name: "1200X Kuva", rarity: "Common", chance: 98 }];
  const bundle: Bundle = {
    observed_at: 1_700_000_000,
    inventory: [
      inv("/Relic/K1Bronze", "Lith K1 Intact", "relic", 5),
      inv("/Relic/C1Bronze", "Axi C1 Intact", "relic", 5),
      inv("/Relic/R2Bronze", "Meso R2 Intact", "relic", 5),
      ...(o.requiem ? [inv("/Relic/RQ1Bronze", "Requiem I Intact", "relic", 5)] : []),
      mastered(RHINO, "Rhino Prime"),
      ...(o.citrineBuilt === false ? [] : [mastered(CITRINE, "Citrine Prime")]),
    ],
    catalog: [
      {
        uniqueName: RHINO, name: "Rhino Prime", category: "Warframes", masterable: true, isPrime: true, releaseDate: "2014-07-29",
        components: [
          { uniqueName: "/R/Bp", name: "Blueprint", ducats: 100, itemCount: 1 },
          { uniqueName: "/R/Chassis", name: "Chassis", ducats: 15, itemCount: 1 },
          { uniqueName: "/R/Helmet", name: "Neuroptics", ducats: 45, itemCount: 1 },
          { uniqueName: "/R/Systems", name: "Systems", ducats: 45, itemCount: 1 },
        ],
      },
      {
        uniqueName: CITRINE, name: "Citrine Prime", category: "Warframes", masterable: true, isPrime: true, releaseDate: "2026-09-23",
        components: [
          { uniqueName: "/C/Bp", name: "Blueprint", ducats: 100, itemCount: 1 },
          { uniqueName: "/C/Helmet", name: "Neuroptics", ducats: 45, itemCount: 1 },
        ],
      },
      {
        uniqueName: STEFLOS, name: "Steflos Prime", category: "Primary", masterable: true, isPrime: true, releaseDate: "2026-09-23",
        components: [{ uniqueName: "/S/Bp", name: "Blueprint", ducats: 45, itemCount: 1 }],
      },
    ] as Bundle["catalog"],
    relics: [
      { uniqueName: "/Relic/K1Bronze", name: "Lith K1 Intact", vaulted: false, rewards: reward("Rhino Prime Systems Blueprint") },
      { uniqueName: "/Relic/C1Bronze", name: "Axi C1 Intact", vaulted: false, rewards: reward("Citrine Prime Neuroptics Blueprint") },
      { uniqueName: "/Relic/R2Bronze", name: "Meso R2 Intact", vaulted: true, rewards: reward("Rhino Prime Chassis Blueprint") },
      ...(o.requiem ? [{ uniqueName: "/Relic/RQ1Bronze", name: "Requiem I Intact", vaulted: true, rewards: reward("Rhino Prime Chassis Blueprint") }] : []),
      ...(o.extraRelics ?? []),
    ],
    prices: { prices, max_rank_prices: {} },
  };
  const live = { fissures: null, resurgence: o.varzia ? o.varzia.map((uniqueName) => ({ uniqueName })) : null, resurgenceExpiry: null, baro: o.baro ? { activation: "2026-12-11T13:00:00Z", expiry: "2026-12-13T13:00:00Z", location: "Somewhere", inventory: o.baro.map((uniqueName) => ({ uniqueName, item: "Something", ducats: 300, credits: 100000 })) } : null };
  return buildModel(bundle, live as never);
}

const RELICS = ["Lith K1 Relic", "Axi C1 Relic", "Meso R2 Relic"];
const index = indexItems(RELICS.map((name) => ({ id: name.split(" ")[1].toLowerCase(), slug: name.toLowerCase().replace(/ /g, "_"), gameRef: null, name, maxRank: null, subtypes: ["intact", "exceptional", "flawless", "radiant"], tags: ["relic"] })) as never);
const item = (name: string): MarketItem => index.byName.get(name.toLowerCase())!;
const rules = (f: (r: SparesRules["relics"]) => void = () => {}): SparesRules => {
  const r = defaultSparesRules();
  for (const c of SPARE_CATEGORIES) r[c].on = c === "relics";
  f(r.relics);
  return r;
};
const choices = (r: SparesRules): RelicChoices => r.relics;
const rows = (m: Model, r: SparesRules = rules()) => spareRows(m, null, sell, 0, 1, new Map(), choices(r)).filter((x) => x.kind === "relic");
const row = (m: Model, name: string, r: SparesRules = rules()) => rows(m, r).find((x) => x.name === name)!;
const relicTargets = (m: Model, r: SparesRules) => sellTargets(m, r, advice, index, sell).filter((t) => catOfTarget(t) === "relics");
const going = (ts: SellTarget[]) => ts.filter((t) => !t.hold).map((t) => t.name).sort();
const held = (ts: SellTarget[]) => Object.fromEntries(ts.filter((t) => t.hold).map((t) => [t.name, t.ruleText]));
const ctx = (m: Model, extra: Partial<BulkContext> = {}): BulkContext =>
  ({ model: m, index, orders: [], me: { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true }, books: {}, minPrice: 1, minShare: 0, floors: {}, paused: {}, sell, advice, platform: "pc", ...extra }) as BulkContext;
const seller = (platinum: number, id = "s") => ({ id, type: "sell", platinum, quantity: 1, rank: null, subtype: "intact", visible: true, user: { id, ingameName: `Seller${id}`, status: "ingame", platform: "pc", crossplay: true } });
const guard = (m: Model, r: SparesRules, name: string, quantity = 5, platinum = 5, platform: string | null = "pc") =>
  guardListing({ model: m, index, sell, advice, rules: r, platform, now: +m.observedAt! + 10 * 60_000 }, { item: item(name), rank: null, subtype: "intact", quantity, platinum });

/** Today's rule from its parts: every copy kept when it drops a needed part, a number is missing, or a crack is worth at least the price. */
const todayKeeps = (m: Model, x: SpareRow) => relicsYouNeed(m).has(x.name.replace(/ Relic$/, "")) || x.crack == null || x.price == null || x.crack >= x.price;

test("the usual choices are today's: what may go, on this account and on the demo account", () => {
  assert.deepEqual(defaultRelicChoices(), { crackToo: false, newest: true, vaulted: true, needed: false });
  const m = world();
  for (const x of rows(m)) assert.equal(x.keep, todayKeeps(m, x) ? x.quantity : 0, x.name);
  // Left out (every page but Sell spares) and the usual choices count the same.
  assert.deepEqual(spareRows(m, null, sell), spareRows(m, null, sell, 0, 1, new Map(), defaultRelicChoices()));
  assert.deepEqual(going(relicTargets(m, rules())), ["Axi C1 Relic", "Meso R2 Relic"]);
  // The demo account: every relic row as the rule before the choices had it.
  const demo = (f: string) => JSON.parse(readFileSync(new URL(`../demo/${f}`, import.meta.url), "utf8"));
  const dm = buildModel(demo("dev-bundle.json"), undefined, null, null, null, demo("dev-recipe-data.json"));
  const drows = rows(dm);
  assert.ok(drows.length > 10 && drows.some((x) => x.keep === 0) && drows.some((x) => x.keep === x.quantity));
  for (const x of drows) assert.equal(x.keep, todayKeeps(dm, x) ? x.quantity : 0, `${x.name} ${x.subtype}`);
  // The plan's targets: what goes is what the rule lets go; the rest are held lines, never sent.
  const dts = sellTargets(dm, rules(), advice, indexItems(demo("dev-market-items.json")), sell).filter((t) => catOfTarget(t) === "relics");
  const free = new Set(drows.filter((x) => !todayKeeps(dm, x)).map((x) => `${x.name}|${x.subtype}`));
  assert.deepEqual(new Set(dts.filter((t) => !t.hold).map((t) => `${t.name}|${t.subtype}`)), free);
  assert.ok(dts.filter((t) => t.hold).every((t) => t.hold!.takeDown === false && !free.has(`${t.name}|${t.subtype}`)));
});

test("the usual choices: the held lines change nothing the plan sends, a listing of yours included", () => {
  const m = world();
  const r = rules();
  const ts = relicTargets(m, r);
  assert.deepEqual(held(ts), { "Lith K1 Relic": "Worth cracking" });
  const orders = [{ id: "mine", itemId: "k1", type: "sell", platinum: 9, quantity: 2, rank: null, subtype: "intact", visible: true, updatedAt: null }];
  const c = ctx(m, { orders: orders as never, books: { axi_c1_relic: [seller(5)], meso_r2_relic: [seller(5)] } as never });
  const withLines = bulkPlan(c, r, ts);
  const without = bulkPlan(c, r, ts.filter((t) => !t.hold));
  assert.equal(planSignature(withLines), planSignature(without));
  assert.ok(planSignature(withLines).length > 0);
  // Your listing for the held relic stays as you listed it, and the plan says why, in the option's words.
  const line = withLines.find((a) => a.type === "skip" && a.name === "Lith K1 Relic");
  assert.match(line && line.type === "skip" ? line.why : "", /^Worth more cracked: about 6p an intact crack, 3p sold \(Sell spares, Relics: "Relics worth more cracked too" is off\)/);
});

test("relics worth more cracked too: offered at what they fetch, never above a crack for its sake; every other floor holds", () => {
  const m = world();
  const on = rules((x) => (x.crackToo = true));
  const k1 = row(m, "Lith K1 Relic", on);
  assert.deepEqual([k1.spare, k1.crack, k1.relicHold], [5, 6, []]);
  assert.match(k1.why, /sold anyway \(Relics worth more cracked too\)$/);
  const ts = relicTargets(m, on);
  const t = ts.find((x) => x.name === "Lith K1 Relic")!;
  assert.deepEqual([t.hold, t.crack, t.ruleText, t.rule], [undefined, undefined, "Worth more cracked too", "relics.crackToo"]);
  // Relics that beat a crack anyway keep their own words. With the option on, no relic's crack value
  // is a floor (what automatic repricing's limits say); with it off, theirs is.
  assert.deepEqual(ts.filter((x) => x.name !== "Lith K1 Relic").map((x) => [x.ruleText, x.crack]), [["Beats a crack", undefined], ["Beats a crack", undefined]]);
  assert.deepEqual(relicTargets(m, rules()).filter((x) => !x.hold && x.name !== "Lith K1 Relic").map((x) => [x.ruleText, x.crack]), [["Beats a crack", 2], ["Beats a crack", 2]]);
  // Priced at the cheapest in game (3p), not held just above the 6p crack.
  const books = { lith_k1_relic: [seller(3)] } as never;
  const plan = bulkPlan(ctx(m, { books }), on, [t]);
  assert.deepEqual(plan.map((a) => (a.type === "create" ? `${a.item.name} ${a.quantity}@${a.platinum}` : a.type)), ["Lith K1 Relic 5@3"]);
  // Off: not offered at all; on with the same book, under a 4p minimum: left out.
  assert.equal(going(relicTargets(m, rules())).includes("Lith K1 Relic"), false);
  const under = bulkPlan(ctx(m, { books, minPrice: 4 }), on, [t]);
  assert.deepEqual(under.map((a) => [a.type, a.rule]), [["skip", "plan.min"]]);
  // A floor of your own for the listing still holds above the 3p in game.
  const floored = bulkPlan(ctx(m, { books, floors: { "k1||intact": 4 } }), on, [t]);
  assert.equal(floored[0].type === "create" && floored[0].platinum, 4);
  // The copies to keep still hold.
  const keep2 = relicTargets(m, rules((x) => ((x.crackToo = true), (x.keep = 2)))).find((x) => x.name === "Lith K1 Relic")!;
  assert.equal(keep2.quantity, 3);
});

test("relics worth more cracked too: a crack value unknown no longer keeps it, a price unknown still does", () => {
  const on = rules((x) => (x.crackToo = true));
  const noCrack = world({ systemsPrice: null });
  assert.deepEqual([row(noCrack, "Lith K1 Relic").spare, row(noCrack, "Lith K1 Relic").relicHold], [0, ["noCrack"]]);
  assert.equal(row(noCrack, "Lith K1 Relic", on).spare, 5);
  const noPrice = world({ k1Price: null });
  const kept = row(noPrice, "Lith K1 Relic", on);
  assert.deepEqual([kept.spare, kept.relicHold], [0, ["noPrice"]]);
  assert.equal(held(relicTargets(noPrice, on))["Lith K1 Relic"], "No price");
});

test("the three groups: each tick lets its relics go, the usual ones keep today's plan", () => {
  const m = world();
  // Vaulted off: Meso R2 is held, and says so.
  const noVaulted = rules((x) => (x.vaulted = false));
  assert.deepEqual(going(relicTargets(m, noVaulted)), ["Axi C1 Relic"]);
  assert.deepEqual(held(relicTargets(m, noVaulted)), { "Lith K1 Relic": "Worth cracking", "Meso R2 Relic": "Vaulted" });
  const r2 = relicTargets(m, noVaulted).find((t) => t.name === "Meso R2 Relic")!;
  assert.deepEqual([r2.hold?.why, r2.rule], ['Vaulted (Sell spares, Relics: "Vaulted relics" isn\'t ticked)', "relics.vaulted"]);
  // Newest off: Axi C1, of Citrine Prime's release, is held.
  const noNewest = rules((x) => (x.newest = false));
  assert.deepEqual(going(relicTargets(m, noNewest)), ["Meso R2 Relic"]);
  assert.match(row(m, "Axi C1 Relic", noNewest).why, /^From the newest Prime release \(Citrine Prime and Steflos Prime\)$/);
  // Needed: Citrine Prime not built, so Axi C1 drops a part still needed: kept by default, as today.
  const unbuilt = world({ citrineBuilt: false });
  assert.deepEqual(going(relicTargets(unbuilt, rules())), ["Meso R2 Relic"]);
  assert.equal(row(unbuilt, "Axi C1 Relic").why, "Drops Citrine Prime Neuroptics Blueprint, which you still need");
  assert.deepEqual(going(relicTargets(unbuilt, rules((x) => (x.needed = true)))), ["Axi C1 Relic", "Meso R2 Relic"]);
  // All three off: only relics in none of the groups go (none here: Lith K1 is worth more cracked).
  const none = rules((x) => ((x.newest = false), (x.vaulted = false)));
  assert.deepEqual(going(relicTargets(m, none)), []);
});

test("a relic in several groups goes only when every group it is in is ticked", () => {
  // Citrine Prime not built: Axi C1 is of the newest release and drops a part still needed.
  const m = world({ citrineBuilt: false });
  const both = (newest: boolean, needed: boolean) => going(relicTargets(m, rules((x) => ((x.newest = newest), (x.needed = needed))))).includes("Axi C1 Relic");
  assert.deepEqual([both(true, true), both(true, false), both(false, true), both(false, false)], [true, false, false, false]);
  const t = relicTargets(m, rules((x) => (x.newest = false))).find((x) => x.name === "Axi C1 Relic")!;
  assert.equal(t.ruleText, "Newest release, Parts you need");
  assert.equal(t.hold?.why, 'From the newest Prime release (Citrine Prime and Steflos Prime); drops Citrine Prime Neuroptics Blueprint, which you still need (Sell spares, Relics: "Newest Prime release" and "Relics for parts you need" aren\'t ticked)');
});

test("Varzia's returning relics count as vaulted, never as the newest release; a relic the tables drop stays farmable in her stock", () => {
  // Meso R2 (in no drop table) and Lith K1 (in the tables) in Varzia's stock.
  const m = world({ varzia: ["/Relic/R2Bronze", "/Relic/K1Bronze"], systemsPrice: 100 });
  assert.equal(newestPrimeRelease(m).relics.has("Meso R2"), false);
  const r2 = row(m, "Meso R2 Relic", rules((x) => (x.vaulted = false)));
  assert.deepEqual([r2.spare, r2.relicHold, r2.why], [0, ["vaulted"], "In Varzia's stock, counted as vaulted"]);
  assert.equal(row(m, "Meso R2 Relic").spare, 5, "vaulted ones ticked (the usual): it goes, as before");
  // Farmable wins over Resurgence: Lith K1 is no vaulted relic, so the vaulted tick never holds it.
  assert.equal(m.relicGroups.get("Lith K1")?.kind, "farmable");
  assert.equal(row(m, "Lith K1 Relic", rules((x) => (x.vaulted = false))).relicHold?.includes("vaulted") ?? false, false);
});

test("a Vendor relic in the sell plan: Baro's counts with the vaulted ones while he stocks it, Palladino's is gettable", () => {
  const keepVaulted = rules((x) => (x.vaulted = false));
  // Baro stocks Meso R2 (in no drop table): the badge says Vendor, the plan keeps it with the vaulted ones.
  const here = world({ baro: ["/Relic/R2Bronze"], requiem: true });
  assert.deepEqual([here.relicGroups.get("Meso R2")?.kind, here.relicGroups.get("Meso R2")?.seller], ["vendor", "Baro Ki'Teer"]);
  const r2 = row(here, "Meso R2 Relic", keepVaulted);
  assert.deepEqual([r2.spare, r2.relicHold, r2.why], [0, ["vaulted"], "Baro Ki'Teer sells it this visit, counted as vaulted"]);
  assert.equal(relicTargets(here, keepVaulted).find((t) => t.name === "Meso R2 Relic")?.hold !== undefined, true, "held, never offered");
  assert.equal(newestPrimeRelease(here).relics.has("Meso R2"), false);
  // He leaves: plain Vaulted, held the same way.
  const gone = world({ requiem: true });
  const left = row(gone, "Meso R2 Relic", keepVaulted);
  assert.deepEqual([gone.relicGroups.get("Meso R2")?.kind, left.spare, left.relicHold, left.why], ["vaulted", 0, ["vaulted"], "Vaulted"]);
  // Palladino always sells Requiem I: Vendor, gettable, never held for being vaulted, Baro or not.
  for (const m of [here, gone]) {
    assert.deepEqual([m.relicGroups.get("Requiem I")?.kind, m.relicGroups.get("Requiem I")?.seller], ["vendor", "Palladino"]);
    assert.equal(row(m, "Requiem I Relic", keepVaulted).relicHold?.includes("vaulted") ?? false, false);
  }
});

test("the newest Prime release: the latest Prime warframe's date in the item table, or relics the item table doesn't know yet", () => {
  const m = world();
  const n = newestPrimeRelease(m);
  assert.deepEqual([n.date, n.names, [...n.relics]], ["2026-09-23", ["Citrine Prime", "Steflos Prime"], ["Axi C1"]]);
  // A relic still in the drop tables that drops a Prime part the item table has no item for: a
  // release newer than the item table. It is the newest, and the dated one no longer is.
  const newer = world({ extraRelics: [{ uniqueName: "/Relic/X1Bronze", name: "Neo X1 Intact", vaulted: false, rewards: [{ name: "Example Prime Chassis Blueprint", rarity: "Rare", chance: 2 }] }] });
  const nn = newestPrimeRelease(newer);
  assert.deepEqual([nn.date, nn.names, [...nn.relics]], [null, ["Example Prime"], ["Neo X1"]]);
  // A vaulted relic with an unknown part (an old one the item table names otherwise) tells nothing.
  const old = world({ extraRelics: [{ uniqueName: "/Relic/X2Bronze", name: "Neo X2 Intact", vaulted: true, rewards: [{ name: "Kavasa Prime Buckle", rarity: "Rare", chance: 2 }] }] });
  assert.deepEqual([...newestPrimeRelease(old).relics], ["Axi C1"]);
  // A relic that can still be farmed, dropping a reward of a Prime item the item table knows (Rhino
  // Prime) with no part entry for that reward (no ducats, not tradable, spelled otherwise): an old
  // release, never the newest. The dated release still is, and stays held when its tick is off.
  const farmableOld = { uniqueName: "/Relic/X3Bronze", name: "Neo X3 Intact", vaulted: false, rewards: [{ name: "Rhino Prime Buckle", rarity: "Rare", chance: 2 }] };
  const mismatch = world({ extraRelics: [farmableOld] });
  const nm = newestPrimeRelease(mismatch);
  assert.deepEqual([nm.date, nm.names, [...nm.relics]], ["2026-09-23", ["Citrine Prime", "Steflos Prime"], ["Axi C1"]]);
  assert.deepEqual(going(relicTargets(mismatch, rules((x) => (x.newest = false)))), ["Meso R2 Relic"]);
  // Beside a release the item table doesn't know yet, only that release is the newest.
  const both = world({ extraRelics: [farmableOld, { uniqueName: "/Relic/X1Bronze", name: "Neo X1 Intact", vaulted: false, rewards: [{ name: "Example Prime Chassis Blueprint", rarity: "Rare", chance: 2 }] }] });
  assert.deepEqual([...newestPrimeRelease(both).relics], ["Neo X1"]);
  // On the demo data's real names: the dated release, with relics that still drop, none vaulted.
  const demo = (f: string) => JSON.parse(readFileSync(new URL(`../demo/${f}`, import.meta.url), "utf8"));
  const dm = buildModel(demo("dev-bundle.json"), undefined, null, null, null, demo("dev-recipe-data.json"));
  const dn = newestPrimeRelease(dm);
  assert.deepEqual([dn.date, dn.names], ["2026-09-23", ["Citrine Prime", "Corufell Prime", "Steflos Prime"]]);
  assert.ok(dn.relics.size > 0, "its relics are found by the item table's part names");
  for (const base of dn.relics) assert.equal(dm.relicGroups.get(base)?.vaulted, false, base);
});

test("the last check follows the same choices: nothing they forbid goes, nothing they allow is refused", () => {
  const m = world();
  // Worth more cracked: refused by default, let through with the choice on.
  assert.equal(guard(m, rules(), "Lith K1 Relic", 5, 3).ok, false);
  assert.equal(guard(m, rules((x) => (x.crackToo = true)), "Lith K1 Relic", 5, 3).ok, true);
  // Vaulted: let through by default, refused with the tick off.
  assert.equal(guard(m, rules(), "Meso R2 Relic").ok, true);
  assert.equal(guard(m, rules((x) => (x.vaulted = false)), "Meso R2 Relic").ok, false);
  // Newest release: the same.
  assert.equal(guard(m, rules(), "Axi C1 Relic").ok, true);
  assert.equal(guard(m, rules((x) => (x.newest = false)), "Axi C1 Relic").ok, false);
  // Needed: refused by default, let through with the tick on.
  const unbuilt = world({ citrineBuilt: false });
  assert.equal(guard(unbuilt, rules(), "Axi C1 Relic").ok, false);
  assert.equal(guard(unbuilt, rules((x) => (x.needed = true)), "Axi C1 Relic").ok, true);
  // The copies to keep hold in the last check too.
  assert.equal(guard(m, rules((x) => (x.keep = 2)), "Meso R2 Relic", 4).ok, false);
  assert.equal(provenSpare({ model: m, index, sell, advice, rules: rules((x) => (x.keep = 2)) }, "other", item("Meso R2 Relic"), null, "intact")?.spare, 3);
});

/** Every choice away from the usual: relics worth more cracked go, the three groups the other way round. */
const allOther = (x: SparesRules["relics"]) => ((x.crackToo = true), (x.newest = false), (x.vaulted = false), (x.needed = true));

test("the Relics row unticked: its greyed-out choices decide nothing in the last check, as before them; the copies to keep still hold", () => {
  const m = world();
  const unbuilt = world({ citrineBuilt: false });
  const off = rules((x) => (allOther(x), (x.on = false)));
  const on = rules(allOther);
  // Worth more cracked: refused with the row unticked, let through with it ticked.
  assert.deepEqual([guard(m, off, "Lith K1 Relic", 5, 3).ok, guard(m, on, "Lith K1 Relic", 5, 3).ok], [false, true]);
  // Vaulted and the newest release: let through unticked, refused ticked.
  assert.deepEqual([guard(m, off, "Meso R2 Relic").ok, guard(m, on, "Meso R2 Relic").ok], [true, false]);
  assert.deepEqual([guard(m, off, "Axi C1 Relic").ok, guard(m, on, "Axi C1 Relic").ok], [true, false]);
  // A relic that drops a part still needed: refused unticked, and its words name the part.
  const needed = guard(unbuilt, rules((x) => ((x.needed = true), (x.on = false))), "Axi C1 Relic");
  assert.equal(needed.ok, false);
  assert.match(needed.ok ? "" : needed.why, /Citrine Prime Neuroptics Blueprint/);
  assert.equal(guard(unbuilt, rules((x) => (x.needed = true)), "Axi C1 Relic").ok, true);
  // The copies to keep hold with the row unticked, as on main.
  assert.equal(guard(m, rules((x) => ((x.keep = 2), (x.on = false))), "Meso R2 Relic", 4).ok, false);
  assert.equal(provenSpare({ model: m, index, sell, advice, rules: rules((x) => ((x.keep = 2), (x.on = false))) }, "other", item("Meso R2 Relic"), null, "intact")?.spare, 3);
});

test("a console: rules saved on a PC with the Relics row ticked and every choice changed decide nothing there, and do again back on a PC", () => {
  const m = world();
  const unbuilt = world({ citrineBuilt: false });
  const saved = rules(allOther);
  // A platform not known (missing) is the safe side: as on a console.
  for (const [platform, choices] of [["xbox", false], ["ps4", false], ["switch", false], [null, false], ["pc", true]] as const) {
    // The last check: as on main on a console, as chosen on a PC.
    assert.equal(guard(m, saved, "Lith K1 Relic", 5, 3, platform).ok, choices, `${platform}: worth more cracked`);
    assert.equal(guard(m, saved, "Meso R2 Relic", 5, 5, platform).ok, !choices, `${platform}: vaulted`);
    assert.equal(guard(m, saved, "Axi C1 Relic", 5, 5, platform).ok, !choices, `${platform}: newest`);
    assert.equal(guard(unbuilt, rules((x) => (x.needed = true)), "Axi C1 Relic", 5, 5, platform).ok, choices, `${platform}: needed`);
  }
  assert.deepEqual(relicChoicesIn(saved.relics, undefined), defaultRelicChoices());
  assert.deepEqual(relicChoicesIn(saved.relics, "pc"), relicChoicesOf(saved.relics));
});

test("the store's relic choices: the saved ones only while Settings and the market read both say PC", async () => {
  const { mkt, settings } = pass;
  const m = world();
  const saved = rules(allOther);
  mkt.advice = advice;
  const was = mkt.platform;
  const at = (set: "pc" | "xbox" | null, read: "pc" | "xbox") => {
    mkt.rules = set ? { ...settings({}), platform: set, spares: saved } : null;
    mkt.platform = read;
    return [mkt.relicChoices().crackToo, mkt.crackFloor(m, "Lith K1 Relic", "intact")];
  };
  try {
    assert.deepEqual(at("pc", "pc"), [true, null]);
    // A switch from a console to a PC: Settings says PC at once, the market read is still the console's.
    assert.deepEqual(at("pc", "xbox"), [false, 7]);
    // The other way: Settings says the console at once.
    assert.deepEqual(at("xbox", "pc"), [false, 7]);
    // Settings not in yet.
    assert.deepEqual(at(null, "pc"), [false, 7]);
    // The last check reads the same: in the switch's moment, Lith K1 at 3p (worth more cracked) is refused.
    mkt.rules = { ...settings({}), platform: "pc", spares: saved };
    mkt.platform = "xbox";
    const ctx = (mkt as unknown as { guardContext(m: Model): Parameters<typeof guardListing>[0] }).guardContext(m);
    assert.equal(ctx.platform, "xbox");
    assert.equal(guardListing({ ...ctx, index, sell, advice, fullMode: undefined, now: +m.observedAt! + 10 * 60_000 }, { item: item("Lith K1 Relic"), rank: null, subtype: "intact", quantity: 5, platinum: 3 }).ok, false);
    mkt.platform = "pc";
    const pcCtx = (mkt as unknown as { guardContext(m: Model): Parameters<typeof guardListing>[0] }).guardContext(m);
    assert.equal(guardListing({ ...pcCtx, index, sell, advice, fullMode: undefined, now: +m.observedAt! + 10 * 60_000 }, { item: item("Lith K1 Relic"), rank: null, subtype: "intact", quantity: 5, platinum: 3 }).ok, true);
  } finally {
    mkt.platform = was;
  }
  // The plan's own calls name the platform the same way: both (Plan, and Apply's check) take their
  // context from the one helper that names it.
  const store = readFileSync(new URL("../src/lib/marketStore.svelte.ts", import.meta.url), "utf8");
  assert.equal(store.match(/bulkPlan\(/g)?.length, 2);
  assert.equal(store.match(/bulkPlan\(this\.bulkContext\(/g)?.length, 2);
  assert.match(store, /private bulkContext\([^\n]*\{\n\s*return \{[^\n]*platform: this\.marketPlatform\(\)/);
});

test("the Relics row's summary reads the choices as the plan does: a value that isn't true or false is the usual one", () => {
  const odd = rules();
  Object.assign(odd.relics, { crackToo: "yes", newest: 0, vaulted: null, needed: "no" });
  assert.equal(summaryOf("relics", odd), summaryOf("relics", rules()));
});

test("saved rules from before the choices load with the usual ones; junk reads as the usual ones", () => {
  const old = sparesSettingsOf({ spares: { version: 2, relics: { on: true, keep: 1 } } });
  assert.deepEqual(old.relics, { on: true, keep: 1, ...defaultRelicChoices() });
  const junk = sparesSettingsOf({ spares: { version: 2, relics: { on: true, keep: 0, crackToo: "yes", newest: 0, vaulted: null, needed: [] } } });
  assert.deepEqual(junk.relics, { on: true, keep: 0, ...defaultRelicChoices() });
  const saved = sparesSettingsOf({ spares: { version: 2, relics: { on: true, keep: 0, crackToo: true, newest: false, vaulted: false, needed: true } } });
  assert.deepEqual(saved.relics, { on: true, keep: 0, crackToo: true, newest: false, vaulted: false, needed: true });
  // The old switches (before version 2) too.
  assert.deepEqual(sparesSettingsOf({ bulk: { other: true } }).relics, { on: true, keep: 0, ...defaultRelicChoices() });
  assert.equal(isUsual(defaultSparesRules()), true);
  assert.equal(isUsual({ ...defaultSparesRules(), relics: { ...defaultSparesRules().relics, needed: true } }), false);
});

test("the Relics row's summary: unchanged for the usual choices, each other choice said", () => {
  assert.equal(summaryOf("relics", defaultSparesRules()), "Only when it sells for more than a crack · none kept");
  assert.equal(summaryOf("relics", rules((x) => ((x.crackToo = true), (x.vaulted = false), (x.newest = false), (x.needed = true), (x.keep = 1)))), "Even when a crack is worth more · the newest release and vaulted ones kept · ones for parts you need too · keep 1 of each");
});

test("the repricer's crack floor: none while relics worth more cracked may go, or they'd never sell", async () => {
  const { mkt } = await import("./support/pass");
  const { defaultMarketSettings } = await import("../src/lib/backend");
  const m = world();
  const before = { rules: mkt.rules, advice: mkt.advice };
  mkt.advice = advice;
  mkt.rules = { ...defaultMarketSettings(), spares: rules() };
  assert.equal(mkt.crackFloor(m, "Lith K1 Relic", "intact"), 7, "just above the 6p crack");
  mkt.rules = { ...defaultMarketSettings(), spares: rules((x) => (x.crackToo = true)) };
  assert.equal(mkt.crackFloor(m, "Lith K1 Relic", "intact"), null);
  // The Relics row unticked: its greyed-out switch changes nothing.
  mkt.rules = { ...defaultMarketSettings(), spares: rules((x) => ((x.crackToo = true), (x.on = false))) };
  assert.equal(mkt.crackFloor(m, "Lith K1 Relic", "intact"), 7);
  // Saved on a PC with the row ticked and the switch on, then the platform a console: there is no
  // Sell spares there, so the crack value is a floor again, as the console's words say; Orders'
  // crack tag reads the same choices. Back on a PC, the switch decides again.
  const saved = rules(allOther);
  for (const [platform, floor] of [["xbox", 7], ["ps4", 7], ["switch", 7], ["mobile", 7], ["pc", null]] as const) {
    mkt.rules = { ...defaultMarketSettings(), platform, spares: saved };
    assert.equal(mkt.crackFloor(m, "Lith K1 Relic", "intact"), floor, platform);
    assert.deepEqual(mkt.relicChoices(), platform === "pc" ? relicChoicesOf(saved.relics) : defaultRelicChoices(), platform);
  }
  Object.assign(mkt, before);
  const orders = readFileSync(new URL("../src/lib/tabs/Orders.svelte", import.meta.url), "utf8");
  assert.match(orders, /function crackHeld[\s\S]{0,400}mkt\.relicChoices\(\)\.crackToo/);
  assert.doesNotMatch(orders, /spares\??\.relics\??\.crackToo/);
});

test("an automatic repricing pass goes under a relic's crack value on a PC with the switch on, and not on a console", async () => {
  const { h, mkt, order, settings, timedPass, logText } = pass;
  // Rhino Prime Systems at 1500p: a crack of Lith K1 is worth 30p, its floor 31p.
  const m = world({ systemsPrice: 1500 });
  const k1 = item("Lith K1 Relic");
  mkt.advice = advice;
  mkt.rules = { ...settings({}), platform: "xbox", spares: rules(allOther) };
  const floor = mkt.crackFloor(m, k1.name, "intact")!;
  assert.equal(floor, 31);
  // Listed and approved at 40p (on its own the pass may go to 28p); sellers ask 10p.
  const run = async (platform: "pc" | "xbox") => {
    h.it = k1;
    h.mine = [order(40, platform, { itemId: k1.id, subtype: "intact" })];
    h.book = [pass.seller(10, "intact"), pass.seller(10, "intact"), pass.seller(11, "intact")];
    h.sent = [];
    mkt.advice = advice;
    const s = settings({ [`${k1.id}||intact`]: 40 }, { platform, spares: rules(allOther) });
    mkt.rules = s;
    await timedPass(s, m);
    return h.sent.map(([, p]) => p);
  };
  const pc = await run("pc");
  assert.ok(pc.length === 1 && pc[0] < 30, `PC: ${pc} ${logText()}`);
  const onConsole = await run("xbox");
  assert.ok(onConsole.length === 1 && onConsole[0] >= floor, `console: ${onConsole} ${logText()}`);
});

test("relics worth more cracked too: the relic minimum still holds", () => {
  const m = world();
  const on = rules((x) => (x.crackToo = true));
  const t = relicTargets(m, on).find((x) => x.name === "Lith K1 Relic")!;
  const books = { lith_k1_relic: [seller(3)] } as never;
  // A 4p relic minimum, the global one 1p: the 3p relic is left out, in the minimum's words.
  const under = bulkPlan(ctx(m, { books, minPrice: 1, minByCategory: { relics: 4 } }), on, [t]);
  assert.equal(under.length, 1);
  assert.equal(under[0].type, "skip");
  assert.match(under[0].type === "skip" ? under[0].why : "", /under your 4p relic minimum/);
  // A 2p relic minimum lets it go at 3p.
  const over = bulkPlan(ctx(m, { books, minPrice: 1, minByCategory: { relics: 2 } }), on, [t]);
  assert.deepEqual(over.map((a) => (a.type === "create" ? `${a.item.name} ${a.quantity}@${a.platinum}` : a.type)), ["Lith K1 Relic 5@3"]);
});

test("rules made without the relic choices (by hand, or before they existed) plan as the usual ones", () => {
  const m = world();
  const bare = rules();
  bare.relics = { on: true, keep: 0 } as SparesRules["relics"];
  assert.deepEqual(relicChoicesOf(bare.relics), defaultRelicChoices());
  assert.deepEqual(relicChoicesOf({ newest: "yes", needed: true } as never), { ...defaultRelicChoices(), needed: true });
  assert.deepEqual(rows(m, bare), rows(m));
  assert.deepEqual(relicTargets(m, bare), relicTargets(m, rules()));
  // A choice that isn't true or false (rules not read through the saved file's checks) is the usual
  // one in the plan as in the rows: Lith K1, worth more cracked, stays held and keeps its crack value.
  const odd = rules();
  Object.assign(odd.relics, { crackToo: "yes", newest: 1, vaulted: null });
  assert.deepEqual(rows(m, odd), rows(m));
  assert.deepEqual(relicTargets(m, odd), relicTargets(m, rules()));
  assert.ok(relicTargets(m, odd).filter((t) => !t.hold).every((t) => t.crack === 2));
});

test("the Relics row draws the four choices, each switch bound to its own saved choice", () => {
  const panel = readFileSync(new URL("../src/lib/ui/SparesPlan.svelte", import.meta.url), "utf8");
  for (const [name, key] of [["spares.relics-crack-too", "crackToo"], ["spares.relics-newest", "newest"], ["spares.relics-vaulted", "vaulted"], ["spares.relics-needed", "needed"]] as const) {
    assert.match(panel, new RegExp(`<Switch name="${name.replace(/\./g, "\\.")}" bind:on=\\{rules\\.relics\\.${key}\\} disabled=\\{off\\("relics"\\)\\} label=\\{RELIC_CHOICE_LABEL\\.${key}\\}`), name);
  }
  assert.match(panel, /<legend class="register">Sell these too<\/legend>/);
  assert.equal(listNames(["Citrine Prime"]), "Citrine Prime");
  assert.equal(listNames(["Citrine Prime", "Steflos Prime", "Corufell Prime"]), "Citrine Prime, Steflos Prime and Corufell Prime");
  assert.equal(listNames([]), "");
});
