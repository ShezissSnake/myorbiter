// What a card on Relics says of the parts in a relic: which ones the search found and which are
// needed, and the chance one crack gives them, from the copies held. And a search for a part none
// of the relics held drop: the relics that do.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel, type Model } from "../src/lib/core/model";
import { relicParts, unheldParts, unheldWords } from "../src/lib/core/relicChance";
import { relicRows } from "../src/lib/core/views";
import { relicsFor } from "../src/lib/core/wishlist";
import { nameSet, namesHolding } from "../src/lib/ui/table";
import type { Bundle, CatalogItem, InventoryRow, Live } from "../src/lib/core/types";

const inv = (item_id: string, name: string, category: string, quantity: number, extra: Partial<InventoryRow> = {}): InventoryRow => ({
  item_id, name, category, quantity, mastered: false, image_name: null, rank: null, max_rank: null, ...extra,
});
const prime = (name: string, parts: string[]) => ({
  uniqueName: `/W/${name.replace(/ /g, "")}`, name, category: "Warframes", masterable: true, isPrime: true,
  components: parts.map((p) => ({ uniqueName: `/W/${name.replace(/ /g, "")}${p.replace(/ /g, "")}`, name: p, ducats: 45, itemCount: 1 })),
}) as CatalogItem;
const LEX = { ...prime("Lex Prime", ["Blueprint", "Barrel", "Receiver"]), category: "Secondary" } as CatalogItem;
const AKLEX = { ...prime("Aklex Prime", ["Blueprint", "Link"]), category: "Secondary" } as CatalogItem;
AKLEX.components!.push({ uniqueName: LEX.uniqueName, name: "Lex Prime", itemCount: 2 } as never);
const MESA = prime("Mesa Prime", ["Blueprint", "Chassis Blueprint", "Systems Blueprint"]);
const ASH = prime("Ash Prime", ["Blueprint"]);

const ODDS = { Intact: { Common: 25.33, Uncommon: 11, Rare: 2 }, Exceptional: { Common: 23.33, Uncommon: 13, Rare: 4 }, Flawless: { Common: 20, Uncommon: 17, Rare: 6 }, Radiant: { Common: 16.67, Uncommon: 20, Rare: 10 } } as const;
type Ref = keyof typeof ODDS;
const SUFFIX: Record<Ref, string> = { Intact: "Bronze", Exceptional: "Silver", Flawless: "Gold", Radiant: "Platinum" };
const idOf = (base: string, ref: Ref) => `/Relic/${base.replace(" ", "")}${SUFFIX[ref]}`;
const relic = (base: string, rewards: [string, "Common" | "Uncommon" | "Rare"][], vaulted = true, refs = Object.keys(ODDS) as Ref[]) =>
  refs.map((ref) => ({ uniqueName: idOf(base, ref), name: `${base} ${ref}`, vaulted, rewards: rewards.map(([name, rarity]) => ({ name, rarity, chance: ODDS[ref][rarity] })) }));
const RELICS = [
  ...relic("Lith L1", [["Forma Blueprint", "Common"], ["Lex Prime Receiver", "Common"], ["Ash Prime Blueprint", "Uncommon"], ["Lex Prime Barrel", "Rare"]]),
  ...relic("Axi M1", [["Mesa Prime Chassis Blueprint", "Uncommon"], ["Forma Blueprint", "Common"]]),
  ...relic("Neo M2", [["Mesa Prime Blueprint", "Uncommon"], ["Mesa Prime Systems Blueprint", "Rare"]]),
  ...relic("Meso M3", [["Mesa Prime Blueprint", "Common"]], false),
] as unknown as Bundle["relics"];
const held = (base: string, ref: Ref, n = 1) => inv(idOf(base, ref), `${base} ${ref}`, "relic", n);
const model = (inventory: InventoryRow[], relics = RELICS, live?: Live): Model =>
  buildModel({ observed_at: 1_700_000_000, inventory, catalog: [LEX, AKLEX, MESA, ASH], relics, prices: { prices: {}, max_rank_prices: {} } } as unknown as Bundle, live);
const rowOf = (m: Model, base = "Lith L1") => relicRows(m).find((r) => r.base === base)!;
const mastered = (i: CatalogItem) => inv(i.uniqueName, i.name, "weapon", 1, { mastered: true });
const near = (a: number | null | undefined, b: number) => assert.ok(a != null && Math.abs(a - b) < 1e-6, `${a} is ${b}`);

test("each needed part is named with the chance the copies held give, best first", () => {
  const m = model([held("Lith L1", "Intact", 3)]);
  const p = relicParts(m, rowOf(m), [], 1);
  assert.equal(p.found, null);
  assert.deepEqual(p.need!.parts.map((x) => [x.name, x.chance, x.refinement]), [["Lex Prime Receiver", 25.33, "Intact"], ["Ash Prime Blueprint", 11, "Intact"], ["Lex Prime Barrel", 2, "Intact"]]);
  near(p.need!.any, 38.33);
});

test("a relic held only as Exceptional, Flawless or Radiant is given that one's chance, never an intact one's", () => {
  for (const ref of ["Exceptional", "Flawless", "Radiant"] as const) {
    const m = model([held("Lith L1", ref)]);
    const by = new Map(relicParts(m, rowOf(m), [], 1).need!.parts.map((x) => [x.name, x]));
    assert.equal(by.get("Lex Prime Barrel")!.chance, ODDS[ref].Rare);
    assert.equal(by.get("Lex Prime Receiver")!.chance, ODDS[ref].Common);
    assert.equal(by.get("Lex Prime Barrel")!.refinement, ref);
  }
});

test("held in two refinements: each part by the copy best for it, and all of them by one copy", () => {
  const m = model([held("Lith L1", "Intact"), held("Lith L1", "Radiant")]);
  const { need } = relicParts(m, rowOf(m), [], 1);
  const by = new Map(need!.parts.map((x) => [x.name, x]));
  assert.deepEqual([by.get("Lex Prime Receiver")!.chance, by.get("Lex Prime Receiver")!.refinement], [25.33, "Intact"], "a common part drops most from an intact relic");
  assert.deepEqual([by.get("Lex Prime Barrel")!.chance, by.get("Lex Prime Barrel")!.refinement], [10, "Radiant"]);
  // One crack is one copy: 46.67 from the radiant one, not the best of each added up (55.33).
  near(need!.any, 46.67);
  assert.equal(need!.refinement, "Radiant");
  // The Wishlist page gives the same chance for the same part.
  for (const x of need!.parts) {
    const w = relicsFor(m, x.name)[0];
    assert.deepEqual([w.best, w.bestRefinement], [x.chance, x.refinement], x.name);
  }
});

test("a radshare counts the chance that any of the four relics gives it", () => {
  const m = model([held("Lith L1", "Radiant")]);
  const { need } = relicParts(m, rowOf(m), [], 4);
  near(need!.parts.find((x) => x.name === "Lex Prime Barrel")!.chance, (1 - 0.9 ** 4) * 100);
  near(need!.any, (1 - (1 - 0.4667) ** 4) * 100);
});

test("what counts as needed is what the rest of the app calls needed", () => {
  const names = (rows: InventoryRow[]) => {
    const m = model([held("Lith L1", "Intact"), ...rows]);
    return relicParts(m, rowOf(m), [], 1).need?.parts.map((x) => x.name) ?? null;
  };
  // A part in hand isn't needed; with Lex mastered and Aklex not, a second Lex still is.
  assert.deepEqual(names([inv("/W/AshPrimeBlueprint", "Ash Prime Blueprint", "prime_part", 1)]), ["Lex Prime Receiver", "Lex Prime Barrel"]);
  assert.deepEqual(names([mastered(LEX), mastered(ASH)]), ["Lex Prime Receiver", "Lex Prime Barrel"]);
  assert.equal(names([mastered(LEX), mastered(AKLEX), mastered(ASH)]), null, "nothing left to need");
});

test("the searched part has the first place, needed or not, and isn't said twice", () => {
  const m = model([held("Lith L1", "Intact"), mastered(ASH)]);
  const p = relicParts(m, rowOf(m), ["Ash Prime Blueprint"], 1);
  assert.deepEqual(p.found!.parts.map((x) => [x.name, x.needed, x.chance]), [["Ash Prime Blueprint", false, 11]]);
  assert.deepEqual(p.need!.parts.map((x) => x.name), ["Lex Prime Receiver", "Lex Prime Barrel"]);
  const q = relicParts(m, rowOf(m), ["Lex Prime Receiver", "Lex Prime Barrel"], 1);
  assert.deepEqual(q.found!.parts.map((x) => [x.name, x.needed]), [["Lex Prime Receiver", true], ["Lex Prime Barrel", true]]);
  near(q.found!.any, 27.33);
  assert.equal(q.need, null);
});

test("odds the relic list doesn't have for the copy held are unknown, not an intact relic's", () => {
  const m = model([held("Lith L1", "Flawless")], relic("Lith L1", [["Lex Prime Barrel", "Rare"]], true, ["Intact", "Radiant"]) as unknown as Bundle["relics"]);
  const { need } = relicParts(m, rowOf(m), [], 1);
  assert.deepEqual(need, { parts: [{ name: "Lex Prime Barrel", needed: true, chance: null, refinement: null }], any: null, refinement: null });
});

const search = (m: Model, q: string) => {
  const known = nameSet(m.sourcesByReward.keys());
  return unheldParts(m, (names) => namesHolding(q, names, known));
};

test("a part none of the relics held drop: the relics that do, and whose part it is", () => {
  const m = model([held("Lith L1", "Intact")]);
  const none = search(m, "mesa prime")!;
  assert.equal(none.what, "a Mesa Prime part");
  assert.deepEqual(none.parts.map((p) => p.name), ["Mesa Prime Blueprint", "Mesa Prime Chassis Blueprint", "Mesa Prime Systems Blueprint"]);
  // The one that still drops comes before the vaulted one.
  assert.deepEqual(none.parts[0].relics.map((r) => [r.base, r.kind]), [["Meso M3", "farmable"], ["Neo M2", "vaulted"]]);
  assert.equal(search(m, "mesa prime systems")!.what, "Mesa Prime Systems Blueprint");
  assert.equal(search(m, "prime blueprint"), null, "Lith L1 has one");
});

test("a relic held that drops it, or a name no relic has, isn't a part none of them drop", () => {
  const m = model([held("Axi M1", "Radiant")]);
  assert.equal(search(m, "mesa prime"), null, "Axi M1 drops a Mesa Prime part");
  assert.equal(search(m, "excalibur prime"), null);
  assert.equal(search(m, ""), null);
});

test("a whole part name finds that part alone, though the relics held drop only longer names", () => {
  // Axi M1 drops the Chassis Blueprint: not what "Mesa Prime Blueprint" asks for.
  const m = model([held("Axi M1", "Radiant")]);
  assert.deepEqual(search(m, "Mesa Prime Blueprint")!.parts.map((p) => p.name), ["Mesa Prime Blueprint"]);
  const page = readFileSync("src/lib/tabs/Relics.svelte", "utf8");
  assert.match(page, /itemNames = \$derived\(nameSet\(model\.sourcesByReward\.keys\(\)\)\)/, "the page knows every relic's rewards by name, not only those of the relics held");
});

test("none of yours is only said of relics that are known", () => {
  assert.equal(unheldWords("a Mesa Prime part", "mesa prime", false, 0), "None of your relics drop a Mesa Prime part.");
  assert.equal(unheldWords(null, " chassis ", false, 0), "None of your relics drop anything called “chassis”.");
  assert.match(unheldWords("a Mesa Prime part", "mesa prime", true, 0), /haven't been read yet, so whether one of them drops a Mesa Prime part isn't known/);
  assert.match(unheldWords("a Mesa Prime part", "mesa prime", false, 1), /^None of your relics in the relic list drop .* 1 more of yours isn't in the list yet, so what it drops isn't known\.$/);
  assert.match(unheldWords("a Mesa Prime part", "mesa prime", false, 3), /3 more of yours aren't in the list yet, so what they drop isn't known\.$/);
});

const own = (rewards: [string, number][]) =>
  model([held("Neo M2", "Intact")], [{ uniqueName: idOf("Neo M2", "Intact"), name: "Neo M2 Intact", vaulted: true, rewards: rewards.map(([name, chance]) => ({ name, rarity: "Common", chance })) }] as unknown as Bundle["relics"]);

test("a relic whose every reward is needed is certain to give one, though its odds round to 99.99", () => {
  const m = own([["Mesa Prime Blueprint", 66.66], ["Mesa Prime Systems Blueprint", 33.33]]);
  assert.equal(relicParts(m, rowOf(m, "Neo M2"), [], 1).need!.any, 100);
  assert.equal(relicParts(m, rowOf(m, "Neo M2"), [], 4).need!.any, 100);
});

test("listed rewards that come to 76% are no certainty, all of them needed or not", () => {
  const m = own([["Mesa Prime Blueprint", 50], ["Mesa Prime Systems Blueprint", 26]]);
  near(relicParts(m, rowOf(m, "Neo M2"), [], 1).need!.any, 76);
});

test("a reward listed twice in a relic is one line with both its odds, and the relic is listed once", () => {
  const m = own([["Mesa Prime Blueprint", 10], ["Mesa Prime Blueprint", 15], ["Forma Blueprint", 75]]);
  const { need } = relicParts(m, rowOf(m, "Neo M2"), [], 1);
  assert.deepEqual(need!.parts.map((x) => [x.name, x.chance]), [["Mesa Prime Blueprint", 25]]);
  const none = model([], [...relic("Neo M2", [["Mesa Prime Blueprint", "Common"], ["Mesa Prime Blueprint", "Rare"]])] as unknown as Bundle["relics"]);
  assert.deepEqual(search(none, "mesa prime")!.parts[0].relics.map((r) => r.base), ["Neo M2"]);
});
