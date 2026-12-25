// Words for the Mods page that depend on what is kept, kept apart so they can be tested.
import { buildsNamed, type BuildUse } from "./builds/uses";
import { keptByBuilds, LICH_KEEP_ALL } from "./views";

/**
 * What a mod's spare copies are spare beyond: your best copy and one to give away, or, for a mod
 * kept for liches (Requiem, Antivirus), the copies kept for them; and the copies only a saved build
 * keeps, with which build.
 */
export function spareBeyond(r: { extras: number; keptFor: string | null; keep?: number; ranks?: { rank: number; count: number; installed?: number }[]; builds?: BuildUse[]; charges?: boolean }): string {
  const build = r.ranks ? buildKept({ ...r, ranks: r.ranks }) : null;
  if (!r.keptFor) return `${r.extras} spare, beyond your best copy${build ? `, one to give away and ${build}` : " and one to give away"}`;
  return `${r.extras} spare, beyond the ${r.keep == null || r.keep === LICH_KEEP_ALL ? "copies" : r.keep} kept${build ? ` and ${build}` : ""}`;
}

/** "the copy kept for your saved build …": the copies only saved builds keep, and which; null when none are. */
export function buildKept(r: Parameters<typeof keptByBuilds>[0]): string | null {
  const kept = keptByBuilds(r);
  if (!kept.length) return null;
  const n = kept.reduce((k, b) => k + b.count, 0);
  return `the ${n === 1 ? "copy" : `${n} copies`} kept for ${buildsNamed(kept.flatMap((b) => b.builds))}`;
}

/** The spare copies of every tradable mod: what Mods' Spare copies counts, whatever its filters show. */
export function modsSpareCopies(rows: { extras: number; tradable: boolean }[]): number {
  return rows.reduce((n, r) => n + (r.tradable ? r.extras : 0), 0);
}
