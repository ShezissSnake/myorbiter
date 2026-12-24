// What kind of relic each one is now, of four, in this order (the first that fits wins):
//  - farmable: in a drop table (whoever else also sells it);
//  - vendor: in no drop table, but a trader sells it: a fixed seller (src/lib/data/relic-sellers.json,
//    filled by hand from the wiki, e.g. Palladino's Requiem I–IV for Riven Slivers), or Baro Ki'Teer
//    while his live stock (the worldstate) has it;
//  - resurgence: in no drop table, in Varzia's live stock;
//  - vaulted: none of these.
// A vendor relic counts as gettable wherever a farmable one does (acquiring, advice, the overlay),
// so `vaulted` stays true only for the last two kinds. Sell spares is the exception: it counts
// Baro's relics as vaulted (his stock is short-lived) and only a fixed seller's as gettable
// (relicGroupOf in spares.ts). The overlay (TennoScope) knows only
// "farmable", "resurgence" and "vaulted": a vendor relic goes to it as "farmable" (vaultWord in
// pick.ts; bridge.rs's relic list marks a fixed seller's relics not vaulted).
import sellers from "../data/relic-sellers.json";

export type RelicKind = "farmable" | "vendor" | "resurgence" | "vaulted";

/** Relics that a trader always sells, by "Era Code": the seller's name. bridge.rs keeps the same list (a test holds the two equal). */
export const FIXED_SELLERS: Readonly<Record<string, string>> = sellers;

/** The seller named for a relic in Baro's live stock. */
export const BARO = "Baro Ki'Teer";

/**
 * The relics Baro brings on some visits and no mission drops, by "Era Code": for what a page says of
 * them while he isn't here with one (their kind goes by his live stock alone). From the wiki's
 * Module:Void/data, 24 December 2026.
 */
export const BARO_VISIT_RELICS: ReadonlySet<string> = new Set(["Neo O1", "Axi A2", "Axi A5", "Axi M5", "Axi V8"]);

/**
 * A relic's kind. `inTables`: a drop table has it (or, with no tables read, TennoScope's list doesn't
 * call it vaulted); `seller`: who sells it now, if anyone; `inResurgence`: in Varzia's stock.
 */
export function relicKind(inTables: boolean, seller: string | null, inResurgence: boolean): RelicKind {
  if (inTables) return "farmable";
  if (seller) return "vendor";
  if (inResurgence) return "resurgence";
  return "vaulted";
}
