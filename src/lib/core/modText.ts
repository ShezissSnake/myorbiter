// Words for the Mods page that depend on what is kept, kept apart so they can be tested.
import { LICH_KEEP_ALL } from "./views";

/**
 * What a mod's spare copies are spare beyond: your best copy and one to give away, or, for a mod
 * kept for liches (Requiem, Antivirus), the copies kept for them.
 */
export function spareBeyond(r: { extras: number; keptFor: string | null; keep?: number }): string {
  if (!r.keptFor) return `${r.extras} spare, beyond your best copy and one to give away`;
  return `${r.extras} spare, beyond the ${r.keep == null || r.keep === LICH_KEEP_ALL ? "copies" : r.keep} kept`;
}

/** The spare copies of every tradable mod: what Mods' Spare copies counts, whatever its filters show. */
export function modsSpareCopies(rows: { extras: number; tradable: boolean }[]): number {
  return rows.reduce((n, r) => n + (r.tradable ? r.extras : 0), 0);
}
