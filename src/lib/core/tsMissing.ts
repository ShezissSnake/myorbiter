/**
 * What the player is told when the TennoScope that comes inside MyOrbiter is gone from where the
 * installer put it (most likely an antivirus took it). The status says it (`bundled_missing`, with
 * `bundled_path`); companion.rs has the same words for its errors (`missing_message`). When the
 * whole `tennoscope` folder is gone, or MyOrbiter couldn't tell its own folder, on a build that was
 * installed with a copy (`bundled_expected`), the words say to install MyOrbiter again
 * (`lostCopy`, `lostWords`; companion.rs `lost_message`).
 */

import { onWindows } from "../backend";

/** The first sentence, up to the path. */
export const MISSING_LEAD = "The TennoScope inside MyOrbiter is missing:";

/** What to do, after the path, on Windows: where Windows Security keeps what it removed (docs/install.md says the same). */
export const MISSING_TAIL_WINDOWS = "An antivirus may have removed it. Restore it from the antivirus's quarantine (in Windows Security: Virus & threat protection, then Protection history), or allow it there and reinstall MyOrbiter by running its installer again.";

/** What to do, after the path, elsewhere. */
export const MISSING_TAIL_ELSEWHERE = "An antivirus may have removed it. Restore it from the antivirus's quarantine or allow it, or reinstall MyOrbiter.";

/** What to do, after the path, on the system given. */
export const missingTailFor = (windows: boolean) => (windows ? MISSING_TAIL_WINDOWS : MISSING_TAIL_ELSEWHERE);

/** What to do, after the path, on this system. */
export const MISSING_TAIL = missingTailFor(onWindows);

/** The whole message, the path as plain text. */
export const missingWords = (path: string, windows = onWindows) => `${MISSING_LEAD} ${path}. ${missingTailFor(windows)}`;

/** The path to name when the copy inside MyOrbiter is missing, else null (a status from an older MyOrbiter side has no such field). */
export const missingPath = (st: { bundled_missing?: boolean; bundled_path?: string | null } | null | undefined): string | null =>
  st?.bundled_missing && st.bundled_path ? st.bundled_path : null;

/** The whole `tennoscope` folder is gone (or MyOrbiter couldn't tell its own folder) on an installed build: where it was looked for, when known. */
export interface LostCopy {
  path: string | null;
}

/**
 * No TennoScope at all on a build that was installed with one (`bundled_expected`), no program
 * chosen in Settings, and not the missing file `missingPath` names: the copy's whole folder is
 * gone, or MyOrbiter couldn't tell where it was installed. Null otherwise, and for a development
 * build or a status from an older MyOrbiter side, which keep the words that point to Settings.
 */
export const lostCopy = (st: { binary: string | null; custom?: string | null; bundled_expected?: boolean; bundled_missing?: boolean; bundled_path?: string | null } | null | undefined): LostCopy | null =>
  st?.bundled_expected && !st.binary && !st.custom?.trim() && !st.bundled_missing ? { path: st.bundled_path ?? null } : null;

/** The first sentence when the copy's whole folder is gone, up to the path. */
export const LOST_LEAD = "The TennoScope that comes with MyOrbiter isn't where it was installed:";

/** The first sentence when MyOrbiter couldn't tell where it was installed. */
export const LOST_NO_PLACE = "MyOrbiter can't find the TennoScope that comes with it.";

/** What to do on Windows: install it again, after allowing it if Windows Security took it. The Settings way stays: a build bundled without its copy (a local `npm run tauri build`) can't be told from an install. */
export const LOST_TAIL_WINDOWS = "Run MyOrbiter's installer again to put it back, or choose its program in Settings, TennoScope. If Windows Security removed it, allow it there first (Virus & threat protection, then Protection history).";

/** What to do elsewhere. */
export const LOST_TAIL_ELSEWHERE = "Reinstall MyOrbiter to put it back, or choose its program in Settings, TennoScope.";

/** The first sentence, with the place it was looked for when known. */
export const lostLead = (lost: LostCopy) => (lost.path ? `${LOST_LEAD} ${lost.path}.` : LOST_NO_PLACE);

/** What to do, on the system given. */
export const lostTailFor = (windows: boolean) => (windows ? LOST_TAIL_WINDOWS : LOST_TAIL_ELSEWHERE);

/** The copy inside MyOrbiter is known missing: the file alone (`missingPath`, `lost` false) or no copy at all on a build bundled as an install (`lostCopy`, `lost` true). */
export const copyAbsent = (st: Parameters<typeof lostCopy>[0]): (LostCopy & { lost: boolean }) | null => {
  const path = missingPath(st);
  if (path) return { path, lost: false };
  const lost = lostCopy(st);
  return lost ? { ...lost, lost: true } : null;
};

/** Said where the first start would say there's nothing to download or install. With no copy at all, no more than the lost-copy words claim (`lostLead`): a build bundled without one gets them too. */
export const absentWords = (absent: LostCopy & { lost: boolean }) => (absent.lost ? lostLead(absent) : `The TennoScope that comes inside MyOrbiter is missing${absent.path ? ` from ${absent.path}` : ""}.`);

/** Under the Full mode switch or button, greyed out because no TennoScope is found: why, and where to look. */
export const FULL_MODE_NO_TENNOSCOPE = "TennoScope is missing, so this can't be changed yet: the TennoScope panel says how to get it back.";

/** The banner over the pages with no inventory while no TennoScope is found (the no_program fault, which has no banner of its own); its button, Set up, opens the TennoScope panel. */
export const NO_INVENTORY_TS_MISSING = "No inventory: TennoScope is missing, so nothing reads it until it's back. Set up says how to get it back.";

/** The whole message. */
export const lostWords = (lost: LostCopy, windows = onWindows) => `${lostLead(lost)} ${lostTailFor(windows)}`;
