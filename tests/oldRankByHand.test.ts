// A Mastery Rank read long ago, or before a move to a console, never stops a listing made by hand.
// The rank is saved from the inventory read it came with, with no date of its own, and stays as it
// was when the platform changes or Full mode is turned off. By hand it refuses only on PC with a
// recent, whole inventory read; otherwise the listing goes and the form warns first; on a console
// no rank is used. A listing MyOrbiter makes by itself keeps the check as it was. The player, the
// items and the prices are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildModel, type Model } from "../src/lib/core/model";
import { guardListing, handRank, rankWarning, type GuardContext, type GuardResult } from "../src/lib/core/listGuard";
import { indexItems, type MarketItem } from "../src/lib/core/market";
import { loadSettings } from "../src/lib/backend";
import type { Bundle, InventoryRow } from "../src/lib/core/types";

const NOW = Date.UTC(2026, 10, 4, 8, 0, 0);
const DAY = 86_400_000;
const inv = (item_id: string, name: string, category: string, quantity: number, extra: Partial<InventoryRow> = {}): InventoryRow => ({
  item_id, name, category, quantity, mastered: false, image_name: null, rank: null, max_rank: null, ...extra,
});
const LEGEND = "/A/Legend";
const RARE = "/A/Rare";
const VEILED = "/Lotus/Upgrades/Mods/Randomized/RawMeleeRandomMod";
const WEAPON = "/W/Example";
/** A whole read (something mastered in it) taken `ago` before NOW, or no read at all. */
const read = (ago: number | null): Model =>
  buildModel({
    observed_at: ago == null ? null : Math.floor((NOW - ago) / 1000),
    inventory: ago == null ? [] : [
      inv(LEGEND, "Example Legend", "arcane", 3, { rank: 5 }),
      inv(RARE, "Example Rare", "arcane", 3, { rank: 5 }),
      inv(VEILED, "Melee Riven Mod", "mod", 4),
      inv(WEAPON, "Example Weapon", "weapon", 1, { mastered: true }),
    ],
    catalog: [
      { uniqueName: LEGEND, name: "Example Legend", category: "Arcanes", type: "Warframe Arcane", maxRank: 5, tradable: true, rarity: "Legendary" },
      { uniqueName: RARE, name: "Example Rare", category: "Arcanes", type: "Warframe Arcane", maxRank: 5, tradable: true, rarity: "Rare" },
      { uniqueName: WEAPON, name: "Example Weapon", category: "Primary", masterable: true },
    ],
    relics: [],
    prices: {
      prices: { "Example Legend": 8, "Example Rare": 5, "Melee Riven Mod (Veiled)": 30 },
      max_rank_prices: { "Example Legend": 160, "Example Rare": 90 },
      trade_rate: { "Example Legend": [8, 0, ""], "Example Rare": [8, 0, ""], "Melee Riven Mod (Veiled)": [600, 0, ""] },
    },
  } as unknown as Bundle);
const fresh = read(10 * 60_000);
const old = read(60 * DAY);
const none = read(null);

const items: MarketItem[] = [
  { id: "legend", slug: "example_legend", gameRef: LEGEND, name: "Example Legend", maxRank: 5, subtypes: null, tags: ["arcane_enhancement"] },
  { id: "rare", slug: "example_rare", gameRef: RARE, name: "Example Rare", maxRank: 5, subtypes: null, tags: ["arcane_enhancement"] },
  { id: "veiled", slug: "melee_riven_mod_(veiled)", gameRef: VEILED, name: "Melee Riven Mod (Veiled)", maxRank: null, subtypes: null, tags: ["mod"] },
];
const index = indexItems(items);
const byId = (id: string) => index.byId.get(id)!;
/** Sell veiled rivens is on (Sell spares): with it off the keep rules hold every one back. */
const sell = { veiledRivens: true, relicsWorthSelling: false, saveForSets: false };
const ctx = (model: Model, masteryRank: number | null, extra: Partial<GuardContext> = {}): GuardContext => ({ model, index, sell, masteryRank, platform: "pc", fullMode: true, now: NOW, ...extra });
/** One copy, asked for by hand (the listing form) unless `manual` is false. */
const ask = (id: string, c: GuardContext, manual = true) =>
  guardListing(c, { item: byId(id), rank: id === "veiled" ? null : 5, subtype: null, quantity: 1, platinum: id === "veiled" ? 30 : 150, manual });
/** The listing goes up: a refusal fails with its own words. */
const goes = (r: GuardResult, note = "") => assert.ok(r.ok, `${note ? `${note}: ` : ""}${r.ok ? "" : r.why}`);
const LEGEND_NO = "Didn't list Example Legend R5: Trading Legendary arcanes needs Mastery Rank 11, and yours is 10";
const VEILED_NO = "Didn't list Melee Riven Mod (Veiled): Trading rivens needs Mastery Rank 8, and yours is 7";

test("by hand, a rank that came with a recent whole read on PC still refuses; at the rank it goes", () => {
  assert.deepEqual(ask("legend", ctx(fresh, 10)), { ok: false, why: LEGEND_NO });
  goes(ask("legend", ctx(fresh, 11)));
  assert.deepEqual(ask("veiled", ctx(fresh, 7)), { ok: false, why: VEILED_NO });
  goes(ask("veiled", ctx(fresh, 8)));
});

test("by hand, a rank from a read 60 days old doesn't refuse: the player may have ranked up since", () => {
  goes(ask("legend", ctx(old, 10)));
  goes(ask("veiled", ctx(old, 7)));
  // Full mode turned off since: the rank is as old as the last read.
  goes(ask("legend", ctx(old, 10, { fullMode: false })));
  goes(ask("veiled", ctx(old, 7, { fullMode: false })));
});

test("by hand, a saved rank with no inventory read at all doesn't refuse", () => {
  for (const fullMode of [true, false, null]) {
    goes(ask("legend", ctx(none, 10, { fullMode })), `Full mode ${fullMode}`);
    goes(ask("veiled", ctx(none, 7, { fullMode })), `Full mode ${fullMode}`);
  }
});

test("on a console no rank is used: a rank saved on PC before the move refuses nothing by hand", () => {
  for (const platform of ["xbox", "ps4", "switch", "mobile"]) {
    goes(ask("legend", ctx(none, 10, { platform, fullMode: null })), platform);
    goes(ask("veiled", ctx(none, 7, { platform, fullMode: null })), platform);
    // Nor with the PC's last read still on the computer.
    goes(ask("legend", ctx(fresh, 10, { platform })), platform);
  }
  // A platform that isn't known to be a PC (mid-switch, settings not in yet) is no PC.
  goes(ask("legend", ctx(fresh, 10, { platform: null })));
});

test("the saved rank outlives a move to a console: it loads as it was saved, whatever the platform", async () => {
  // The browser path: localStorage stands in for the settings file, and nothing is fetched.
  globalThis.fetch = (() => { throw new Error("no network in this test"); }) as never;
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => JSON.stringify({ market: { platform: "xbox" }, game: { masteryRank: 10 } }), setItem: () => {} };
  const s = await loadSettings();
  assert.equal(s.market.platform, "xbox");
  assert.equal(s.game.masteryRank, 10);
  // And no report of the game clears it: one without a rank leaves every fact as saved (tsReport.test.ts).
});

test("a listing MyOrbiter makes by itself keeps the rank check, whatever the read and the platform", () => {
  for (const model of [fresh, old, none]) {
    for (const platform of ["pc", "xbox", null]) {
      assert.deepEqual(ask("legend", ctx(model, 10, { platform }), false), { ok: false, why: LEGEND_NO });
      assert.deepEqual(ask("veiled", ctx(model, 7, { platform }), false), { ok: false, why: VEILED_NO });
    }
  }
  goes(ask("legend", ctx(fresh, 11), false));
});

test("what needs no rank goes at any rank, by hand and by itself", () => {
  goes(ask("rare", ctx(fresh, 2)));
  goes(ask("rare", ctx(fresh, 2), false));
  goes(ask("rare", ctx(old, 2)));
});

test("how far the saved rank counts by hand: sure with a recent whole read on PC, unsure without one, not used on a console", () => {
  assert.deepEqual(handRank(ctx(fresh, 10)), { sure: 10, unsure: null });
  assert.deepEqual(handRank(ctx(fresh, 10, { fullMode: null })), { sure: 10, unsure: null }, "the read counts, whatever is known of Full mode");
  assert.deepEqual(handRank(ctx(old, 10)), { sure: null, unsure: 10 });
  assert.deepEqual(handRank(ctx(none, 10)), { sure: null, unsure: 10 });
  // Three hours is as old as a read may be (MAX_INVENTORY_AGE_MS): at it the rank counts, a minute past it doesn't.
  assert.deepEqual(handRank(ctx(read(3 * 3_600_000), 10)), { sure: 10, unsure: null });
  assert.deepEqual(handRank(ctx(read(3 * 3_600_000 + 60_000), 10)), { sure: null, unsure: 10 });
  for (const platform of ["xbox", "ps4", "switch", "mobile", null, undefined]) assert.deepEqual(handRank(ctx(fresh, 10, { platform })), { sure: null, unsure: null }, String(platform));
  assert.deepEqual(handRank(ctx(fresh, null)), { sure: null, unsure: null }, "no rank saved");
});

test("the form's warning: said of a rank that may be old and is under what the trade needs, and of nothing else", () => {
  const LEGEND_WARN = "Trading Legendary arcanes needs Mastery Rank 11, and yours was 10 when it was last read from the game. Without a recent, whole inventory read MyOrbiter can't tell whether you have ranked up since: go ahead only if you have reached Mastery Rank 11.";
  assert.equal(rankWarning(ctx(old, 10), byId("legend")), LEGEND_WARN);
  assert.equal(rankWarning(ctx(none, 10), byId("legend")), LEGEND_WARN);
  assert.equal(rankWarning(ctx(old, 7), byId("veiled")), "Trading rivens needs Mastery Rank 8, and yours was 7 when it was last read from the game. Without a recent, whole inventory read MyOrbiter can't tell whether you have ranked up since: go ahead only if you have reached Mastery Rank 8.");
  // Refused instead, so nothing to warn of.
  assert.equal(rankWarning(ctx(fresh, 10), byId("legend")), null);
  // At the rank, with no rank saved, and for what needs none.
  assert.equal(rankWarning(ctx(old, 11), byId("legend")), null);
  assert.equal(rankWarning(ctx(old, 8), byId("veiled")), null);
  assert.equal(rankWarning(ctx(old, null), byId("legend")), null);
  assert.equal(rankWarning(ctx(old, 2), byId("rare")), null);
  // On a console no rank is used, so none is spoken of.
  assert.equal(rankWarning(ctx(none, 10, { platform: "xbox" }), byId("legend")), null);
  assert.equal(rankWarning(ctx(old, 7, { platform: "switch" }), byId("veiled")), null);
});

test("the log line of a listing let go under a rank that may be old says so; one that isn't under it says nothing of the rank", () => {
  const audit = (r: ReturnType<typeof ask>) => (r.ok ? r.audit : r.why);
  const NOTE = "; the saved Mastery Rank (10) is under the 11 trading Legendary arcanes needs, but may be an old one: not held to it";
  assert.equal(audit(ask("legend", ctx(none, 10))), `Example Legend R5: 1 at 150p, as asked (Full mode, before the first inventory read: what you keep wasn't checked)${NOTE}`);
  assert.ok(audit(ask("legend", ctx(old, 10))).endsWith(`(arcane rule) (your inventory was last read 60 days ago: sync first)${NOTE}`), audit(ask("legend", ctx(old, 10))));
  assert.ok(audit(ask("veiled", ctx(old, 7))).endsWith("; the saved Mastery Rank (7) is under the 8 trading rivens needs, but may be an old one: not held to it"), audit(ask("veiled", ctx(old, 7))));
  for (const r of [ask("legend", ctx(old, 11)), ask("legend", ctx(fresh, 11)), ask("rare", ctx(old, 2)), ask("legend", ctx(none, 10, { platform: "xbox" }))]) assert.doesNotMatch(audit(r), /Mastery Rank/);
});
