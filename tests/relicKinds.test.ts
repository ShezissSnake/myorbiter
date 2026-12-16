// A relic's kind, of four, the first that fits: Farmable (a drop table has it), Vendor (a trader
// sells it: a fixed seller, or Baro while his live stock has it), Resurgence (Varzia's stock),
// Vaulted (none of these). Pinned at every place a kind is shown or acted on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildModel, type Model } from "../src/lib/core/model";
import { mergeRelics, type RelicData } from "../src/lib/core/relicData";
import { partAvailability, partSellers, primeVaulted, relicRows, squadRelics } from "../src/lib/core/views";
import { vaultWord } from "../src/lib/core/pick";
import { describe } from "../src/lib/core/describe";
import { wishItem } from "../src/lib/core/wishlist";
import { BARO, FIXED_SELLERS, relicKind } from "../src/lib/core/relicKinds";
import type { Bundle, CatalogItem, Live } from "../src/lib/core/types";

const PROJ = "/Lotus/Types/Game/Projections";
const STORE = "/Lotus/StoreItems/Types/Game/Projections";
/** One relic per base, each dropping one part of its own prime ("Lith M11" → "LithM11 Prime Blueprint"). */
const partOf = (base: string) => `${base.replace(" ", "")} Prime Blueprint`;
const pathOf = (base: string) => `${PROJ}/T1VoidProjection${base.replace(" ", "")}Bronze`;
const BASES = ["Lith M11", "Requiem I", "Neo O1", "Axi A2", "Lith B12", "Meso C1"];
const primeOf = (base: string): CatalogItem => ({
  uniqueName: `/P/${base.replace(" ", "")}Prime`, name: `${base.replace(" ", "")} Prime`, category: "Warframes", masterable: true, isPrime: true,
  components: [{ uniqueName: `/P/Recipes/${base.replace(" ", "")}PrimeBlueprint`, name: "Blueprint", ducats: 45, itemCount: 1 }],
}) as CatalogItem;

/** The drop tables with every one of BASES, those in `dropping` dropping somewhere. */
function tables(dropping: string[]): RelicData {
  return {
    hash: "h", modified: 0, checkedAt: 0,
    relics: BASES.map((b) => ({ name: `${b} Intact`, rewards: [{ name: partOf(b), chance: 25.33, rarity: "Common" }] })),
    drops: Object.fromEntries(dropping.map((b) => [b, [{ location: "Somewhere", chance: 10, rarity: "Rare" }]])),
    paths: Object.fromEntries(BASES.map((b) => [pathOf(b), `${b} Intact`])),
  };
}

const bundle = (data: RelicData): Bundle => ({
  observed_at: 1_700_000_000, inventory: [], catalog: BASES.map(primeOf), relics: mergeRelics([], data), prices: { prices: {}, max_rank_prices: {} },
});
const stock = (bases: string[]) => bases.map((b) => ({ uniqueName: pathOf(b).replace(PROJ, STORE), item: "", ducats: 0, credits: null }));
const live = (o: { varzia?: string[]; baro?: string[]; baroByName?: string[] } = {}): Live => ({
  fissures: null, resurgence: o.varzia ? stock(o.varzia) : null, resurgenceExpiry: null,
  baro: o.baro || o.baroByName ? { activation: "2026-12-11T13:00:00Z", expiry: "2026-12-13T13:00:00Z", location: "Somewhere", inventory: [...stock(o.baro ?? []).map((v) => ({ ...v, ducats: 300, credits: 100000 })), ...(o.baroByName ?? []).map((b) => ({ uniqueName: "/Lotus/StoreItems/Elsewhere/X", item: `${b} Relic`, ducats: 300, credits: 100000 }))] } : null,
});

/** Every place a kind shows, for one relic: the group, the Relics row, the part, the overlay word, a squad relic, the hover card. */
function kindsOf(m: Model, base: string) {
  const g = m.relicGroups.get(base)!;
  const row = relicRows(m, { includeUnowned: true }).find((r) => r.base === base)!;
  const hover = describe(m, `${base} Relic`);
  return {
    group: g.kind,
    row: row.kind,
    part: partAvailability(m, partOf(base)),
    overlay: vaultWord(m, partOf(base)),
    squad: squadRelics(m, [pathOf(base)])[0].status,
    hover: hover?.kind === "relic" ? hover.relicKind : null,
    vaulted: g.vaulted,
    primeVaulted: primeVaulted(m, primeOf(base)),
  };
}

test("the precedence: farmable, then a trader's, then Varzia's, then vaulted", () => {
  assert.equal(relicKind(true, "Palladino", true), "farmable");
  assert.equal(relicKind(false, "Palladino", true), "vendor");
  assert.equal(relicKind(false, null, true), "resurgence");
  assert.equal(relicKind(false, null, false), "vaulted");
  assert.deepEqual(Object.entries(FIXED_SELLERS).sort(), [["Requiem I", "Palladino"], ["Requiem II", "Palladino"], ["Requiem III", "Palladino"], ["Requiem IV", "Palladino"]]);
});

test("a relic in a drop table is never anything but Farmable, whoever else sells it", () => {
  // Every relic drops; each is also in Baro's stock (by path and by name) and in Varzia's, and Requiem I has a fixed seller.
  const m = buildModel(bundle(tables(BASES)), live({ varzia: BASES, baro: BASES, baroByName: BASES }));
  for (const base of BASES) {
    const k = kindsOf(m, base);
    assert.deepEqual(k, { group: "farmable", row: "farmable", part: "farmable", overlay: "farmable", squad: "farmable", hover: "farmable", vaulted: false, primeVaulted: false }, base);
    assert.equal(m.relicGroups.get(base)?.resurgence, false, `${base}: Varzia's too, but farmable`);
    assert.equal(m.relicGroups.get(base)?.seller, null);
  }
});

test("a relic in no drop table and no trader's or Varzia's stock is never anything but Vaulted", () => {
  // Requiem I–IV aside (a fixed seller), with Baro gone and with Baro here selling other things.
  const unsold = BASES.filter((b) => !(b in FIXED_SELLERS));
  for (const l of [live(), live({ baro: [] }), live({ baro: ["Requiem I"], varzia: ["Requiem I"] })]) {
    const m = buildModel(bundle(tables([])), l);
    for (const base of unsold) {
      assert.deepEqual(kindsOf(m, base), { group: "vaulted", row: "vaulted", part: "vaulted", overlay: "vaulted", squad: "vaulted", hover: "vaulted", vaulted: true, primeVaulted: true }, base);
      assert.deepEqual(partSellers(m, partOf(base)), []);
    }
  }
});

test("sold and in no drop table is Vendor, with the seller named; gettable everywhere, and farmable on the overlay", () => {
  // Palladino's Requiem I, always; Baro's Neo O1 by path and Axi A2 by name, while he has them.
  const m = buildModel(bundle(tables(["Lith M11"])), live({ baro: ["Neo O1"], baroByName: ["Axi A2"], varzia: ["Neo O1", "Lith B12"] }));
  for (const [base, seller] of [["Requiem I", "Palladino"], ["Neo O1", BARO], ["Axi A2", BARO]] as const) {
    assert.deepEqual(kindsOf(m, base), { group: "vendor", row: "vendor", part: "vendor", overlay: "farmable", squad: "vendor", hover: "vendor", vaulted: false, primeVaulted: false }, base);
    assert.equal(m.relicGroups.get(base)?.seller, seller, base);
    assert.equal(relicRows(m, { includeUnowned: true }).find((r) => r.base === base)?.seller, seller);
    assert.deepEqual(partSellers(m, partOf(base)), [seller]);
    assert.equal(m.relicGroups.get(base)?.resurgence, false, `${base}: a trader's before Varzia's`);
  }
  assert.equal(kindsOf(m, "Lith B12").group, "resurgence", "Varzia's alone: resurgence");
  assert.equal(kindsOf(m, "Lith B12").overlay, "resurgence");
  assert.equal(kindsOf(m, "Meso C1").group, "vaulted");
  // Baro gone: his relics are vaulted again (the same relic list, a new worldstate).
  const after = buildModel(bundle(tables(["Lith M11"])), live());
  assert.equal(after.relicGroups.get("Neo O1")?.kind, "vaulted");
  assert.equal(after.relicGroups.get("Axi A2")?.kind, "vaulted");
  assert.equal(after.relicGroups.get("Requiem I")?.kind, "vendor", "Palladino's stay");
});

test("Baro's arrival and leaving change the kinds of the same relic list", () => {
  const b = bundle(tables([]));
  const without = buildModel(b, live({ varzia: ["Lith B12"] }));
  const withBaro = buildModel(b, live({ varzia: ["Lith B12"], baro: ["Neo O1"] }));
  const gone = buildModel(b, live({ varzia: ["Lith B12"] }));
  assert.equal(without.relicGroups.get("Neo O1")?.kind, "vaulted");
  assert.equal(withBaro.relicGroups.get("Neo O1")?.kind, "vendor");
  assert.equal(gone.relicGroups.get("Neo O1")?.kind, "vaulted");
  assert.equal(withBaro.relicGroups.get("Lith B12")?.kind, "resurgence");
});

test("a part from a farmable relic and a trader's is farmable; from a trader's and a vaulted one, vendor", () => {
  const data = tables(["Lith M11"]);
  // Meso C1 (vaulted) and Requiem I (Palladino's) both give Lith M11's part too.
  for (const r of data.relics) if (r.name !== "Lith M11 Intact") r.rewards.push({ name: partOf("Lith M11"), chance: 2, rarity: "Rare" });
  const m = buildModel(bundle(data), live());
  assert.equal(partAvailability(m, partOf("Lith M11")), "farmable");
  assert.deepEqual(partSellers(m, partOf("Lith M11")), [], "farmable: no seller named");
  delete data.drops["Lith M11"];
  const sold = buildModel(bundle({ ...data }), live());
  assert.equal(partAvailability(sold, partOf("Lith M11")), "vendor");
  assert.deepEqual(partSellers(sold, partOf("Lith M11")), ["Palladino"]);
  assert.equal(vaultWord(sold, partOf("Lith M11")), "farmable");
});

test("Varzia's filter and the Wishlist's \"Varzia has it\" go by her stock, farmable or not", () => {
  // Lith M11 drops and Varzia sells it; Lith B12 is in no table and she sells it; Meso C1 neither.
  const m = buildModel(bundle(tables(["Lith M11"])), live({ varzia: ["Lith M11", "Lith B12"] }));
  const rows = relicRows(m, { includeUnowned: true });
  const row = (b: string) => rows.find((r) => r.base === b)!;
  assert.deepEqual([row("Lith M11").kind, row("Lith M11").varzia], ["farmable", true]);
  assert.deepEqual([row("Lith B12").kind, row("Lith B12").varzia], ["resurgence", true]);
  assert.deepEqual([row("Meso C1").kind, row("Meso C1").varzia], ["vaulted", false]);
  const varzia = (b: string) => wishItem(m, primeOf(b).uniqueName)!.missing[0].resurgence;
  assert.deepEqual([varzia("Lith M11"), varzia("Lith B12"), varzia("Meso C1")], [true, true, false]);
});

test("the Wishlist names who sells the relic for a part no mission drops one for", () => {
  const m = buildModel(bundle(tables(["Lith M11"])), live({ baro: ["Neo O1"] }));
  const sellers = (b: string) => wishItem(m, primeOf(b).uniqueName)!.missing[0].sellers;
  assert.deepEqual(sellers("Requiem I"), ["Palladino"]);
  assert.deepEqual(sellers("Neo O1"), [BARO]);
  assert.deepEqual(sellers("Lith M11"), [], "farmable: where to farm it instead");
  assert.deepEqual(sellers("Meso C1"), [], "vaulted: nobody sells it");
});

test("with no drop tables read, the relic list's own flag decides: a fixed seller's relic the list marks gettable reads Farmable", () => {
  // No tables: mergeRelics keeps the list as it is (orbiter-relics.json, which marks Palladino's
  // relics not vaulted). Gettable either way; only the word differs (a known limit).
  const entry = (b: string, vaulted: boolean) => ({ uniqueName: pathOf(b), name: `${b} Intact`, vaulted, rewards: [{ name: partOf(b), chance: 25.33, rarity: "Common" }] });
  const theirs = [entry("Requiem I", false), entry("Neo O1", true), entry("Lith M11", false)];
  assert.equal(mergeRelics(theirs, null), theirs);
  const b: Bundle = { observed_at: 1_700_000_000, inventory: [], catalog: BASES.map(primeOf), relics: mergeRelics(theirs, null), prices: { prices: {}, max_rank_prices: {} } };
  const kinds = (m: Model) => ["Requiem I", "Neo O1", "Lith M11"].map((x) => m.relicGroups.get(x)?.kind);
  assert.deepEqual(kinds(buildModel(b, live())), ["farmable", "vaulted", "farmable"]);
  assert.deepEqual(kinds(buildModel(b, live({ baro: ["Neo O1"] }))), ["farmable", "vendor", "farmable"]);
  assert.equal(partAvailability(buildModel(b, live()), partOf("Requiem I")), "farmable");
});
