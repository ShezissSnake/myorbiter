// Your relics by era, for the relic plate on Relics and the Planner: how many you hold, and how
// many of them are radiant. Every relic in the inventory counts, ones the relic data doesn't know yet too:
// those are named from their path, so the era (and Radiant, for a Platinum one) is read from the path.
// One whose era neither its name nor its path says (an era the game adds) still counts: under the
// first word of its name, or under OTHER_ERA.
import { eraOfName, eraOfPath, ERAS, splitRelicName, type Model } from "./model";

export interface EraHold {
  era: string;
  total: number;
  radiant: number;
}

/** Where a relic goes that has no era by its name or path. */
export const OTHER_ERA = "Other";

/**
 * Lith, Meso, Neo, Axi always (a zero says you have none); Requiem, Vanguard and any other when you
 * hold some: an era ERAS doesn't have by the first word of the relic's name ("Fornax A1 Intact"),
 * and last OTHER_ERA, for relics with neither a name nor a path that says their era.
 */
export function relicsByEra(m: Model): EraHold[] {
  const by = new Map<string, EraHold>(ERAS.map((e) => [e, { era: e, total: 0, radiant: 0 }]));
  const other: EraHold = { era: OTHER_ERA, total: 0, radiant: 0 };
  for (const [unique, rows] of m.inventoryByBase) {
    for (const r of rows) {
      if (r.category !== "relic" || r.quantity <= 0) continue;
      const split = splitRelicName(r.name);
      const word = split?.base.split(" ")[0] ?? "";
      const known = (split && eraOfName(split.base)) || eraOfPath(unique);
      const era = known ?? (/^[A-Z][a-z]+$/.test(word) && word !== OTHER_ERA ? word : null);
      let e = other;
      if (era) {
        e = by.get(era) ?? { era, total: 0, radiant: 0 };
        by.set(era, e);
      }
      e.total += r.quantity;
      if (split ? split.refinement === "Radiant" : /Platinum$/.test(unique)) e.radiant += r.quantity;
    }
  }
  return [...by.values(), other].filter((e) => e.total > 0 || ["Lith", "Meso", "Neo", "Axi"].includes(e.era));
}
