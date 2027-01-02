// Update 45 (9 December 2026) raised Impact, Puncture and Slash on rivens and gave four spliced
// melee stats their own name syllables. The item data MyOrbiter reads can still carry the numbers
// and names from before it: rivenTables (core/rivens.ts) lays the game's over those, on the cards, in
// an auction and in a listing's grade, and leaves item data that has caught up, or moved on, as it
// is. The demo's catalog, with both states written out here; made-up rivens, auctions and prices.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel } from "../src/lib/core/model";
import { estimateListed, estimateRiven, type RivenModel } from "../src/lib/core/rivenModel";
import { auctionFits, rivenLeftUp, rivenVerdict, stillToClose, type RivenSaleFacts } from "../src/lib/core/rivenSold";
import { auctionItemFor, auctionOf, gradeAuction, isAuctionOf, mayBeAuctionOf, nameBefore45, othersLike, parseMyAuctions, parseRiven, RIVEN_KIND, rivenTables, type AuctionItem, type MyAuction, type Riven, type RivenAuction, type RivenRaw, type RivenStatDef } from "../src/lib/core/rivens";
import { rivenMetaOf } from "../src/lib/core/shapes";
import type { Bundle, CatalogItem, Trade } from "../src/lib/core/types";

const read = (f: string) => JSON.parse(readFileSync(new URL(`../demo/${f}`, import.meta.url), "utf8"));
const model = buildModel(read("dev-bundle.json") as Bundle);
const meta = rivenMetaOf(read("dev-rivens.json"));
const shipped = JSON.parse(readFileSync(new URL("../src/lib/data/riven-model.json", import.meta.url), "utf8")) as RivenModel;
/** A price model with its figures for the three stats `times` as big, trained on `trained`. */
const trainedOn = (m: RivenModel, trained: string, times: number): RivenModel => ({ ...m, trained, ref: Object.fromEntries(Object.entries(m.ref).map(([k, v]) => [k, /\|(impact|puncture|slash)_damage$/.test(k) ? v * times : v])) });
/** The model as one trained before Update 45, whichever the app ships: trained anew, the shipped one knows the newer numbers. */
const modelBefore = (m: RivenModel) => (m.trained < "2026-12-09" ? m : trainedOn(m, "2026-11-02", 1 / 1.5));
const prices = modelBefore(shipped);

const RIFLE = "LotusRifleRandomModRare";
const MELEE = "PlayerMeleeWeaponRandomModRare";
const ZAW = "LotusModularMeleeRandomModRare";
const ARCHGUN = "LotusArchgunRandomModRare";
const PHYSICAL = ["WeaponImpactDamageMod", "WeaponArmorPiercingDamageMod", "WeaponSlashDamageMod"];
const SLUG: Record<string, string> = { WeaponImpactDamageMod: "impact_damage", WeaponArmorPiercingDamageMod: "puncture_damage", WeaponSlashDamageMod: "slash_damage" };
const HEAVY = "WeaponMeleeHeavyAttackDamageMod";
const WINDUP = "WeaponMeleeHeavyAttackChargeMod";
const PARRY = "WeaponMeleeParryAngleMod";
const SLAM = "WeaponMeleeSlamDamageMod";
/** The Melee kind's syllables as the game's own export gives them since Update 45. */
const SYLLABLES: Record<string, [string, string]> = { [HEAVY]: ["tori", "bo"], [WINDUP]: ["uti", "tia"], [PARRY]: ["defi", "so"], [SLAM]: ["proci", "lam"] };

/** What the item data gave for the three before Update 45, kind by kind, as it was written there. */
const before = (type: string, tag: string) =>
  type === ARCHGUN ? 0.0099999998 : type === MELEE || type === ZAW ? 0.0133 : tag === "WeaponArmorPiercingDamageMod" ? 0.01333 : 0.013333;

type WithStats = CatalogItem & { rivenStats: RivenStatDef[] };
const typeOf = (c: CatalogItem) => c.uniqueName.split("/").pop()!;
const randomized = [...model.catalogByUnique.values()].filter((c): c is WithStats => !!(c as WithStats).rivenStats?.length);
/** The seven kinds' item data, each stat as `change` makes it. */
const served = (change: (d: RivenStatDef, type: string) => Partial<RivenStatDef>): WithStats[] =>
  randomized.map((c) => ({ ...c, rivenStats: c.rivenStats.map((d) => ({ ...d, ...change(d, typeOf(c)) })) }));
const OLD = served((d, type) => (PHYSICAL.includes(d.tag) ? { value: before(type, d.tag) } : d.tag in SYLLABLES ? { prefix: "laci", suffix: "nus" } : {}));
const CAUGHT_UP = served((d, type) => (PHYSICAL.includes(d.tag) ? { value: 0.02 } : d.tag in SYLLABLES && type === MELEE ? { prefix: SYLLABLES[d.tag][0], suffix: SYLLABLES[d.tag][1] } : {}));
const old = rivenTables(OLD);
const caughtUp = rivenTables(CAUGHT_UP);

const MAX = 0x3fffffff;
type Roll = [tag: string, roll: number];
const raw = (type: string, compat: string, buffs: Roll[], curses: Roll[] = [], over: Partial<RivenRaw["fp"]> = {}, id = "r1"): RivenRaw => {
  const list = (xs: Roll[]) => xs.map(([Tag, q]) => ({ Tag, Value: Math.round(MAX * q) }));
  return { type: `/Lotus/Upgrades/Mods/Randomized/${type}`, id, fp: { compat, lvl: 8, lvlReq: 12, rerolls: 4, pol: "AP_ATTACK", buffs: list(buffs), curses: list(curses), ...over } };
};
const pathOf = (slug: string) => meta.weapons.find((w) => w.slug === slug)!.gameRef;
const SOMA = pathOf("soma");
const NIKANA = pathOf("nikana");
const riven = (r: RivenRaw, tables = old): Riven => parseRiven(model, tables, r)!;
const form = (r: Riven): AuctionItem => {
  const made = auctionItemFor(meta, r);
  assert.ok("item" in made, "error" in made ? made.error : "");
  return made.item;
};
const auction = (item: AuctionItem, over: Partial<MyAuction> = {}): MyAuction => ({ ...parseMyAuctions([{ id: "a1", starting_price: 100, buyout_price: 100, closed: false, visible: true, item }])[0], ...over });

const SLASH_SOMA = raw(RIFLE, SOMA, [["WeaponCritChanceMod", 0.7], ["WeaponFireIterationsMod", 0.5], ["WeaponSlashDamageMod", 0.5]], [["WeaponImpactDamageMod", 0.5]]);

test("Slash and Impact on a Soma riven read, and go to warframe.market, as the game shows them", () => {
  const r = riven(SLASH_SOMA);
  assert.deepEqual(r.stats.slice(2).map((s) => `${s.display} ${s.label}`), ["+202.5% Slash", "-162% Impact"]);
  assert.deepEqual(form(r).attributes.slice(2), [{ url_name: "slash_damage", positive: true, value: 202.5 }, { url_name: "impact_damage", positive: false, value: -162 }]);
  // The ends of the range, as the game's wiki has them: 182.2% to 222.8%, and as a curse -145.8% to -178.2%.
  const ends = [0, 1].map((q) => riven(raw(RIFLE, SOMA, [["WeaponCritChanceMod", 0.7], ["WeaponFireIterationsMod", 0.5], ["WeaponSlashDamageMod", q]], [["WeaponImpactDamageMod", q]])));
  assert.deepEqual(ends.map((e) => e.stats.slice(2).map((s) => Math.round(s.value * 10000) / 100)), [[182.25, -145.8], [222.75, -178.2]]);
  // How good a roll is stays what it was: its place in the range.
  assert.deepEqual(r.stats.slice(2).map((s) => s.grade), ["B", "B"]);
});

test("the three on every riven kind, as a buff and as a curse, at every rank and both ends of the roll", () => {
  assert.deepEqual([...old.keys()].sort(), Object.keys(RIVEN_KIND).sort(), "all seven kinds");
  // At rank 8 the game's base is 180%, the same on every kind, Arch-guns too; a riven makes it
  // x 1.5 x 1.2 (the disposition) x what its count of buffs and curses gives x the roll.
  const BUFF: Record<string, number> = { "2 0": 0.66, "2 1": 0.66 * 1.25, "3 0": 0.5, "3 1": 0.5 * 1.25 };
  const CURSE: Record<string, number> = { "2 1": 0.33, "3 1": 0.5 };
  const others = ["WeaponCritChanceMod", "WeaponCritDamageMod"];
  let seen = 0;
  for (const type of Object.keys(RIVEN_KIND))
    for (const tag of PHYSICAL)
      for (let lvl = 0; lvl <= 8; lvl++)
        for (const q of [0, 0.5, 1])
          for (const nb of [2, 3]) {
            const at = 1.8 * 1.5 * 1.2 * ((lvl + 1) / 9) * (0.9 + 0.2 * q);
            const near = (got: number, want: number, what: string) => assert.ok(Math.abs(got - want) < 0.000501, `${RIVEN_KIND[type]} ${tag} ${what}, rank ${lvl}, roll ${q}: ${got} for ${want}`);
            for (const nc of [0, 1]) {
              const r = riven(raw(type, SOMA, [[tag, q], ...others.slice(0, nb - 1).map((t): Roll => [t, 0.5])], nc ? [["WeaponStunChanceMod", 0.5]] : [], { lvl }));
              near(r.stats[0].value, at * BUFF[`${nb} ${nc}`], `buff, ${nb} and ${nc}`);
              near(form(r).attributes[0].value / 100, r.stats[0].value, "sent");
              seen++;
            }
            const c = riven(raw(type, SOMA, [...others, "WeaponStunChanceMod"].slice(0, nb).map((t): Roll => [t, 0.5]), [[tag, q]], { lvl }));
            near(c.stats[nb].value, -at * CURSE[`${nb} 1`], `curse, ${nb}`);
            near(form(c).attributes[nb].value / 100, c.stats[nb].value, "sent as a curse");
            seen++;
          }
  assert.equal(seen, 7 * 3 * 9 * 3 * 2 * 3);
});

test("item data that has caught up, or moved on since, is read as it is", () => {
  const flat = (t: Map<string, RivenStatDef[]>) => [...t].map(([k, defs]) => [k, defs]);
  assert.deepEqual(flat(caughtUp), CAUGHT_UP.map((c) => [typeOf(c), c.rivenStats]), "nothing laid over it");
  // Before and after it catches up, the same tables (the physical three to the game's own 0.02).
  assert.deepEqual(flat(old), flat(caughtUp));
  // A later change to the game: its numbers and syllables stand, higher or lower.
  for (const value of [0.025, 0.0175, 0.01]) {
    const later = rivenTables(served((d, type) => (PHYSICAL.includes(d.tag) && type !== ARCHGUN ? { value } : d.tag in SYLLABLES ? { prefix: "novi", suffix: "rem" } : {})));
    for (const [type, defs] of later) {
      if (type !== ARCHGUN) assert.deepEqual(defs.filter((d) => PHYSICAL.includes(d.tag)).map((d) => d.value), [value, value, value], `${type} ${value}`);
      for (const d of defs) if (d.tag in SYLLABLES) assert.deepEqual([d.prefix, d.suffix], ["novi", "rem"]);
    }
  }
  // A stat that has caught up alone keeps its number, and the ones that haven't get the game's.
  const part = rivenTables(served((d, type) => (d.tag === "WeaponSlashDamageMod" ? { value: 0.021 } : PHYSICAL.includes(d.tag) ? { value: before(type, d.tag) } : {})));
  for (const defs of part.values()) for (const d of defs) if (PHYSICAL.includes(d.tag)) assert.equal(d.value, d.tag === "WeaponSlashDamageMod" ? 0.021 : 0.02);
});

test("nothing else in the item data is touched, and the item data itself isn't changed", () => {
  const was = structuredClone(OLD);
  const tables = rivenTables(OLD);
  assert.deepEqual(OLD, was);
  for (const c of OLD) {
    const type = typeOf(c);
    const defs = tables.get(type)!;
    assert.deepEqual(defs.map((d) => d.tag), c.rivenStats.map((d) => d.tag));
    c.rivenStats.forEach((d, i) => {
      if (!PHYSICAL.includes(d.tag) && !(type === MELEE && d.tag in SYLLABLES)) assert.deepEqual(defs[i], d, `${type} ${d.tag}`);
    });
  }
  // A kind MyOrbiter doesn't know is left as the item data has it.
  const unknown = { ...OLD[0], uniqueName: "/Lotus/Upgrades/Mods/Randomized/LotusNewKindRandomModRare" };
  assert.deepEqual(rivenTables([unknown]).get("LotusNewKindRandomModRare"), unknown.rivenStats);
});

const CRIT = "WeaponCritChanceMod";
const SLAM_NIKANA = raw(MELEE, NIKANA, [[CRIT, 0.8], ["WeaponMeleeDamageMod", 0.6], [SLAM, 0.3]], [], { rerolls: 6 });

test("a melee riven with one of the four spliced stats has the name the game gives it; a Zaw one keeps its own", () => {
  assert.equal(riven(SLAM_NIKANA).name, "Crita-visilam");
  assert.equal(riven(raw(MELEE, NIKANA, [[HEAVY, 0.9], ["WeaponCritDamageMod", 0.2]])).name, "Toritis");
  assert.equal(form(riven(SLAM_NIKANA)).name, "crita-visilam");
  for (const [tag, [prefix, suffix]] of Object.entries(SYLLABLES)) {
    const first: Roll[] = [[tag, 0.9], [CRIT, 0.2]];
    const last: Roll[] = [[CRIT, 0.9], [tag, 0.2]];
    const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
    for (const tables of [old, caughtUp]) {
      assert.equal(riven(raw(MELEE, NIKANA, first), tables).name, cap(`${prefix}cron`));
      assert.equal(riven(raw(MELEE, NIKANA, last), tables).name, `Crita${suffix}`);
      assert.equal(riven(raw(ZAW, NIKANA, first), tables).name, "Lacicron", `a Zaw riven, ${tag}`);
      assert.equal(riven(raw(ZAW, NIKANA, last), tables).name, "Critanus", `a Zaw riven, ${tag}`);
    }
  }
  // Chance to Gain Extra Combo Count keeps laci and nus on both kinds.
  assert.equal(riven(raw(MELEE, NIKANA, [["WeaponMeleeComboBonusOnHitMod", 0.9], [CRIT, 0.2]])).name, "Lacicron");
});

test("the new syllables are no other stat's, so a name from before Update 45 is worked out from them alone", () => {
  for (const [type, defs] of old)
    for (const d of defs) {
      if (type === MELEE && d.tag in SYLLABLES) continue;
      for (const [prefix, suffix] of Object.values(SYLLABLES)) assert.ok(!d.prefix?.startsWith(prefix) && !d.suffix?.endsWith(suffix), `${type} ${d.tag}`);
    }
  assert.deepEqual(nameBefore45("Crita-visilam"), { name: "crita-visinus", tags: [SLAM] });
  assert.deepEqual(nameBefore45("Tori-utiso"), { name: "laci-lacinus", tags: [HEAVY, WINDUP, PARRY] });
  assert.equal(nameBefore45("Crita-visinus"), null);
});

// ---------------------------------------------------------------- auctions put up under the older name

const AT = 1_798_000_000;
const sale = (name: string): Trade => ({ uptime: 10, at: AT, partner: "Buyer1", offered: [{ name, rank: 8, count: 1, riven: true }], received: [], platinum_offered: 0, platinum_received: 120 });
const facts = (auctions: MyAuction[], name = "Nikana Crita-visilam", over: Partial<RivenSaleFacts> = {}): RivenSaleFacts => {
  const trade = sale(name);
  return { trade, item: trade.offered[0], autoTrades: true, linked: true, recent: true, auctions, meta, held: { rivens: [], at: AT * 1000 - 60_000 }, seen: AT * 1000 + 2_000, sameRead: true, ...over };
};
/** The same auction as it went up with the item data from before Update 45. */
const olderName = (r: RivenRaw, name: string) => auction({ ...form(riven(r)), name });

test("sold in game, the riven's auction is found by the name in the game's log", () => {
  const up = auction(form(riven(SLAM_NIKANA)));
  assert.equal(auctionFits(meta, up, "Nikana Crita-visilam"), true);
  const v = rivenVerdict(facts([up]));
  assert.equal(v.do === "close" && v.auction.id, "a1");
});

test("an auction already up under the name from before Update 45 still counts as the riven's: not put up twice", () => {
  const r = riven(SLAM_NIKANA);
  const up = olderName(SLAM_NIKANA, "crita-visinus");
  assert.equal(auctionOf(meta, r, [up], [r])?.id, "a1");
  assert.equal(mayBeAuctionOf(up, form(r), othersLike(meta, r, [r])), true, "Sell's own last look refuses a second one");
  // Without the numbers to tell by, too: a riven that can't be put in the auction form.
  assert.equal(auctionOf(meta, { ...r, polarity: null }, [up])?.id, "a1");
  // Another riven that had the same name then is told from it by its stats, as before.
  const twin = riven({ ...raw(MELEE, NIKANA, [[CRIT, 0.8], ["WeaponMeleeDamageMod", 0.6], [PARRY, 0.3]], [], { rerolls: 6 }), id: "r2" });
  assert.equal(twin.name, "Crita-visiso");
  assert.equal(auctionOf(meta, twin, [up], [r, twin]), undefined, "the twin isn't marked as up");
  assert.equal(auctionOf(meta, r, [up], [r, twin])?.id, "a1");
  // The older name stands for the four only: another riven's name is never taken for it.
  assert.equal(auctionOf(meta, riven(raw(MELEE, NIKANA, [[CRIT, 0.8], ["WeaponMeleeDamageMod", 0.6]])), [up]), undefined);
  // An auction that went up with the older, lower numbers is still the riven's.
  const soma = riven(SLASH_SOMA);
  const low = auction({ ...form(soma), attributes: form(soma).attributes.map((x) => (x.url_name === "slash_damage" ? { ...x, value: 135 } : x.url_name === "impact_damage" ? { ...x, value: -108 } : x)) });
  assert.equal(auctionOf(meta, soma, [low], [soma])?.id, "a1");
});

test("sold in game while its auction is up under the older name: told, never closed by itself", () => {
  const up = olderName(SLAM_NIKANA, "crita-visinus");
  const v = rivenVerdict(facts([up]));
  assert.equal(v.do, "tell");
  assert.equal(v.do === "tell" && rivenLeftUp("Buyer1", v.why, v.auctions, 8), "You gave it to Buyer1. MyOrbiter didn't close its auction: it is up under the name the riven had before Update 45. Close it in one click on Orders or Rivens.");
  assert.equal(stillToClose(meta, [up], "a1", "Nikana Crita-visilam", null)?.id, "a1", "the click finds it");
  // One that had the same name then but another of the four isn't the riven sold.
  const parry = olderName(raw(MELEE, NIKANA, [[CRIT, 0.8], ["WeaponMeleeDamageMod", 0.6], [PARRY, 0.3]]), "crita-visinus");
  assert.equal(rivenVerdict(facts([parry])).do, "nothing");
  // One under each name: which was sold isn't known, so neither is closed.
  const both = rivenVerdict(facts([auction(form(riven(SLAM_NIKANA)), { id: "a2" }), up]));
  assert.match(both.do === "tell" ? both.why : "", /more than one of your auctions fits it/);
  // A first syllable too, and a Zaw riven's own name only as it is.
  assert.equal(rivenVerdict(facts([olderName(raw(MELEE, NIKANA, [[HEAVY, 0.9], ["WeaponCritDamageMod", 0.2]]), "lacitis")], "Nikana Toritis")).do, "tell");
  assert.equal(rivenVerdict(facts([up], "Nikana Crita-visinus")).do, "close", "a name that is the auction's own fits as before");
});

/** The held rivens as the app gives them to the decision. */
const holding = (rivens: Riven[], at: number): RivenSaleFacts["held"] => ({ rivens: rivens.map((r) => ({ weapon: "nikana", name: r.name })), at });
const BEFORE_TRADE = AT * 1000 - 60_000;
const AFTER_TRADE = AT * 1000 + 60_000;
const whyOf = (f: RivenSaleFacts) => {
  const v = rivenVerdict(f);
  return v.do === "tell" ? v.why : v.do;
};

test("a riven still held whose auction is up under the older name keeps that auction up when another riven of that name is sold", () => {
  // Chance to Gain Extra Combo Count keeps "nus", so its riven has now the name the slam one had.
  const slam = riven(raw(MELEE, NIKANA, [[CRIT, 0.8], [SLAM, 0.3]], [], {}, "x"));
  const combo = riven(raw(MELEE, NIKANA, [[CRIT, 0.7], ["WeaponMeleeComboBonusOnHitMod", 0.2]], [], {}, "y"));
  assert.deepEqual([slam.name, combo.name], ["Critalam", "Critanus"]);
  const up = auction({ ...form(slam), name: "critanus" });
  assert.equal(whyOf(facts([up], "Nikana Critanus", { held: holding([slam, combo], BEFORE_TRADE) })), "your inventory holds more than one riven that may be it");
  assert.equal(whyOf(facts([up], "Nikana Critanus", { held: holding([slam], AFTER_TRADE) })), "your inventory still holds a riven that may be it");
  // The older name counts for the riven that had it only: one of another name holds nothing back.
  const other = riven(raw(MELEE, NIKANA, [[CRIT, 0.8], [PARRY, 0.3], ["WeaponMeleeDamageMod", 0.1]]));
  const own = auction(form(combo));
  assert.equal(whyOf(facts([own], "Nikana Critanus", { held: holding([combo, other], BEFORE_TRADE) })), "close");
});

test("two rivens of one new name, one up under the older name: the doubt about which was sold is what the player reads", () => {
  const kept = riven(raw(MELEE, NIKANA, [[CRIT, 0.8], [SLAM, 0.3]], [], {}, "x"));
  const sold = riven(raw(MELEE, NIKANA, [[CRIT, 0.6], [SLAM, 0.1]], [], {}, "y"));
  assert.deepEqual([kept.name, sold.name], ["Critalam", "Critalam"]);
  const up = auction({ ...form(kept), name: "critanus" });
  const given = (held: RivenSaleFacts["held"], auctions = [up]) => whyOf(facts(auctions, "Nikana Critalam", { held }));
  assert.equal(given(holding([kept], AFTER_TRADE)), "your inventory still holds a riven that may be it");
  assert.equal(given(holding([kept, sold], BEFORE_TRADE)), "your inventory holds more than one riven that may be it");
  assert.match(given(holding([], AFTER_TRADE), [{ ...up, rank: 0 }]), /^its rank in the game/);
  // With no other riven it may be, the older name is the reason, and still no close.
  for (const held of [holding([kept], BEFORE_TRADE), holding([], AFTER_TRADE)]) assert.equal(given(held), "it is up under the name the riven had before Update 45");
});

/** The stat tables as the item data gave them before Update 45: what an auction put up then was sent with. */
const asSent = new Map(OLD.map((c) => [typeOf(c), c.rivenStats]));

test("an auction up with the older numbers is its own riven's only, so a twin of that weapon and name can be put up", () => {
  const twin = (id: string, slash: number, rerolls: number) => raw(RIFLE, SOMA, [[CRIT, 0.9], ["WeaponFireIterationsMod", 0.6], ["WeaponSlashDamageMod", slash]], [], { rerolls }, id);
  const [a, b] = [twin("a", 0.5, 4), twin("b", 0.2, 9)];
  const mine = [riven(a), riven(b)];
  assert.equal(mine[0].name, mine[1].name);
  const up = auction(form(riven(a, asSent)));
  assert.deepEqual([up.attributes[2].value, form(mine[0]).attributes[2].value], [108, 162]);
  assert.equal(auctionOf(meta, mine[0], [up], mine)?.id, "a1");
  assert.equal(auctionOf(meta, mine[1], [up], mine), undefined, "the twin's card offers Sell");
  assert.equal(mayBeAuctionOf(up, form(mine[1]), othersLike(meta, mine[1], mine)), false, "and Sell takes it");
  assert.equal(mayBeAuctionOf(up, form(mine[0]), othersLike(meta, mine[0], mine)), true, "the one that is up is still refused");
});

test("the older number is known on every kind, as a buff and as a curse, at every rank, and never taken for another roll", () => {
  const others = ["WeaponCritChanceMod", "WeaponCritDamageMod"];
  const rolls = [0, 0.25, 0.5, 0.75, 1];
  let seen = 0;
  for (const type of Object.keys(RIVEN_KIND))
    for (const tag of PHYSICAL)
      for (const curse of [false, true])
        for (let lvl = 0; lvl <= 8; lvl++) {
          const at = (q: number) => raw(type, SOMA, [[others[0], 0.93], [others[1], 0.61], ...(curse ? [] : [[tag, q] as Roll])], curse ? [[tag, q]] : [], { lvl });
          for (const q of rolls) {
            const sent = auction(form(riven(at(q), asSent)));
            for (const p of rolls) assert.equal(isAuctionOf(sent, form(riven(at(p)))), p === q, `${RIVEN_KIND[type]} ${tag} ${curse ? "curse" : "buff"}, rank ${lvl}: sent at roll ${q}, read at ${p}`);
            seen++;
          }
        }
  assert.equal(seen, 7 * 3 * 2 * 9 * 5);
  // The three only: another stat's number two thirds as big is another riven's.
  const r = riven(SLASH_SOMA);
  const low = auction({ ...form(r), attributes: form(r).attributes.map((x, i) => (i === 0 ? { ...x, value: Math.round((x.value / 1.5) * 10) / 10 } : x)) });
  assert.equal(isAuctionOf(low, form(r)), false);
});

// ---------------------------------------------------------------- grades and estimates

const listing = (attributes: RivenAuction["attributes"], rank = 8): RivenAuction => ({ id: "l", price: 100, starting: 80, name: "x", rank, rerolls: 0, mr: 12, polarity: "madurai", attributes, seller: "ExamplePlayer", status: "ingame", updated: "" });

test("Find a riven grades a listing typed with the game's numbers", () => {
  const l = listing(form(riven(SLASH_SOMA)).attributes.map((a) => (a.url_name === "slash_damage" ? { ...a, value: 202.5 } : a.url_name === "impact_damage" ? { ...a, value: -162 } : a)));
  assert.deepEqual(gradeAuction(meta, old, "soma", l).grades.slice(2), ["B", "B"]);
});

test("Find a riven grades a listing typed before Update 45 by the older numbers, not with a better roll than it has", () => {
  const soma = (crit: number, slash: number) => gradeAuction(meta, old, "soma", listing([{ url_name: "critical_chance", value: crit, positive: true }, { url_name: "slash_damage", value: slash, positive: true }]));
  // The same two rolls, typed before and since: a top Critical Chance and a poor Slash.
  for (const slash of [129.5, 194.3]) {
    const g = soma(194.2, slash);
    assert.deepEqual([...g.grades, g.grade], ["A+", "C−", "B"], `${slash} typed`);
  }
  // No such roll, before or since: under the older range, between the two, and over the newer one.
  for (const slash of [110, 170, 245]) assert.deepEqual(soma(194.2, slash).grades, ["A+", "?"], `${slash} typed`);
  // The three only: another stat's number two thirds as big is still no roll.
  assert.equal(soma(129.5, 194.3).grades[0], "?");
});

test("an older listing is graded as its roll on every kind, as a buff and as a curse, at every rank, also once the item data has caught up", () => {
  // The demo's list has no kitgun and no zaw: a made-up one of each.
  const some = meta.weapons.find((w) => w.slug === "lex")!;
  const all = { ...meta, weapons: [...meta.weapons, { ...some, slug: "example_kitgun", group: "kitgun" }, { ...some, slug: "example_zaw", group: "zaw" }] };
  const slugs: Record<string, string> = { [RIFLE]: "soma", [MELEE]: "nikana", [ZAW]: "example_zaw", [ARCHGUN]: "cyngas", LotusPistolRandomModRare: "lex", LotusShotgunRandomModRare: "hek", LotusModularPistolRandomModRare: "example_kitgun" };
  assert.deepEqual(Object.keys(slugs).sort(), Object.keys(RIVEN_KIND).sort());
  let seen = 0;
  for (const [type, slug] of Object.entries(slugs))
    for (const tag of PHYSICAL)
      for (const curse of [false, true])
        for (let lvl = 0; lvl <= 8; lvl++)
          for (const q of [0, 0.08, 0.3, 0.5, 0.7, 0.92, 1]) {
            const r = raw(type, SOMA, [["WeaponCritChanceMod", 0.93], ["WeaponCritDamageMod", 0.61], ...(curse ? [] : [[tag, q] as Roll])], curse ? [[tag, q]] : [], { lvl });
            const at = `${RIVEN_KIND[type]} ${tag} ${curse ? "curse" : "buff"}, rank ${lvl}, roll ${q}`;
            const typedBefore = listing(form(riven(r, asSent)).attributes, lvl);
            // What the older item data made of it, while that was the game's.
            const was = gradeAuction(all, asSent, slug, typedBefore);
            assert.ok(!was.grades.includes("?"), at);
            for (const tables of [old, caughtUp]) {
              const g = gradeAuction(all, tables, slug, typedBefore);
              assert.deepEqual([g.grades, g.grade], [was.grades, was.grade], at);
              assert.ok(Math.abs(g.quality! - was.quality!) < 0.001, at);
              // The same riven typed since: the same roll, but for the rounding to a tenth.
              const since = gradeAuction(all, tables, slug, listing(form(riven(r)).attributes, lvl));
              assert.ok(!since.grades.includes("?") && Math.abs(since.quality! - g.quality!) < 0.02, at);
            }
            seen++;
          }
  assert.equal(seen, 7 * 3 * 2 * 9 * 7);
});

test("the Estimate takes a physical roll for what it is: the price model learned the numbers from before Update 45", () => {
  const any = Array.from({ length: 30 }, (_, i) => ({ price: 40 + i })) as unknown as RivenAuction[];
  const own = (r: Riven, m = prices) => estimateRiven(m, meta, [], r, any)!;
  const listed = (attributes: RivenAuction["attributes"], rank: number, m = prices) => estimateListed(m, meta, [], { weapon: "soma", attributes, rerolls: 4, mr: 12, rank, polarity: "madurai" }, any)!;
  const roll = (q: number, lvl = 8) => riven(raw(RIFLE, SOMA, [[CRIT, 0.7], ["WeaponFireIterationsMod", 0.5], ["WeaponSlashDamageMod", q]], [["WeaponZoomFovMod", 0.5]], { lvl }));
  const typed = (r: Riven, slash?: number) => form(r).attributes.map((a) => (a.url_name === "slash_damage" && slash != null ? { ...a, value: slash } : a));
  const mid = own(roll(0.5));
  // 135% is the number a middle roll had when the model was trained: the same riven, the same figure.
  assert.equal(mid.mid, listed(typed(roll(0.5), 135), 8).mid);
  // A rank 0 riven's own auction reads as the riven does, not as a poor roll.
  for (let rank = 0; rank <= 8; rank++) {
    const r = roll(0.5, rank);
    assert.deepEqual(own(r), mid, `rank ${rank}`);
    const e = listed(typed(r), rank);
    assert.ok(Math.abs(e.mid / mid.mid - 1) < 0.1, `its auction at rank ${rank}: ${e.mid} against ${mid.mid}`);
  }
  // Numbers typed at max rank on a listing marked unranked are still taken as typed.
  for (const slash of [135, 202.5]) assert.equal(listed(typed(roll(0.5), slash), 0).mid, mid.mid, `${slash} typed`);
  // A model trained since has learned the new numbers: they go in as they are.
  const since = trainedOn(prices, "2027-02-01", 1.5);
  for (const q of [0, 0.5, 1]) assert.deepEqual(own(roll(q), since), own(roll(q)), `roll ${q}`);
  // These tests go by a model from before, also once the app ships one trained since.
  for (const q of [0, 0.5, 1]) assert.deepEqual(own(roll(q), modelBefore(since)), own(roll(q)), `roll ${q}, the app's model trained anew`);
});

test("one roll has one Estimate on every kind and at every rank, with the item data from before Update 45 and since", () => {
  const any = Array.from({ length: 30 }, (_, i) => ({ price: 40 + i })) as unknown as RivenAuction[];
  // warframe.market lists an Arch-gun as a rifle; the demo's list has no Kitgun or Zaw, so one of each is made up.
  const made = (kind: string) => ({ slug: `example_${kind}`, gameRef: `/Lotus/Weapons/Example/${kind}`, name: `Example ${kind}`, group: kind, rivenType: kind });
  const all = { ...meta, weapons: [...meta.weapons, made("kitgun"), made("zaw")] };
  const arch = meta.weapons.find((w) => w.group === "archgun")!;
  assert.equal(arch.rivenType, "rifle");
  const weapons: Record<string, string> = { [RIFLE]: "soma", LotusShotgunRandomModRare: "hek", LotusPistolRandomModRare: "lex", [MELEE]: "nikana", [ARCHGUN]: arch.slug, LotusModularPistolRandomModRare: "example_kitgun", [ZAW]: "example_zaw" };
  assert.deepEqual(Object.keys(weapons).sort(), Object.keys(RIVEN_KIND).sort());
  const sent = (r: Riven) => {
    const item = auctionItemFor(all, r);
    if ("error" in item) throw new Error(item.error);
    return item.item.attributes;
  };
  const listed = (weapon: string, attributes: RivenAuction["attributes"], rank: number) => estimateListed(prices, all, [], { weapon, attributes, rerolls: 4, mr: 12, rank, polarity: "madurai" }, any)!.mid;
  let seen = 0;
  const off: string[] = [];
  for (const [type, slug] of Object.entries(weapons))
    for (const tag of PHYSICAL)
      for (const others of [[CRIT], [CRIT, "WeaponCritDamageMod"]])
        for (const curse of [false, true])
          for (const q of [0, 0.25, 0.5, 0.75, 1]) {
            const of = (lvl: number) => raw(type, all.weapons.find((w) => w.slug === slug)!.gameRef, [...others.map((t, i): Roll => [t, 0.7 - 0.2 * i]), [tag, q]], curse ? [["WeaponStunChanceMod", 0.5]] : [], { lvl });
            // Both numbers were rounded to a tenth, and the older base to four places: a price step can
            // lie between them. So the Estimate is one of those the older number has within a hundredth.
            const about = (lvl: number) => [0.99, 0.995, 1, 1.005, 1.01].map((by) => listed(slug, sent(riven(of(lvl), asSent)).map((a) => (a.url_name === SLUG[tag] ? { ...a, value: a.value * by } : a)), lvl));
            const atMax = about(8);
            for (let lvl = 0; lvl <= 8; lvl++) {
              const now = riven(of(lvl));
              const check = (what: string, got: number, was: number[]) => {
                if (got < Math.min(...was) || got > Math.max(...was)) off.push(`${RIVEN_KIND[type]} ${SLUG[tag]} ${what}, ${others.length + 1} buffs${curse ? " and a curse" : ""}, rank ${lvl}, roll ${q}: ${got}p for ${was[2]}p`);
              };
              check("your own", estimateRiven(prices, all, [], now, any)!.mid, atMax);
              // The model's top roll for this one is far too low (SINCE_45): below max rank a listing's number, older or newer, is over it.
              if (!(slug === "hek" && SLUG[tag] === "puncture_damage" && others.length === 1 && !curse && lvl < 8)) check("listed", listed(slug, sent(now), lvl), about(lvl));
              seen++;
            }
          }
  assert.equal(seen, 7 * 3 * 2 * 2 * 5 * 9);
  assert.deepEqual(off, []);
  // An Arch-gun riven's three were half of today's: two of them, high rolls, as the older numbers priced them.
  const two = raw(ARCHGUN, arch.gameRef, [["WeaponImpactDamageMod", 0.8], ["WeaponCritDamageMod", 0.8], ["WeaponSlashDamageMod", 1]], [["WeaponZoomFovMod", 0.5]]);
  assert.deepEqual(estimateRiven(prices, all, [], riven(two), any), estimateRiven(prices, all, [], riven(two, asSent), any));
  // Typed at max rank on a listing marked lower, they are taken as typed: the top roll since is a rifle's there.
  const three = sent(riven(raw(ARCHGUN, arch.gameRef, PHYSICAL.map((t): Roll => [t, 0.6]))));
  for (const rank of [0, 4, 5]) assert.equal(listed(arch.slug, three, rank), listed(arch.slug, three, 8), `marked rank ${rank}`);
});
