/**
 * What the player is told when the TennoScope that comes inside MyOrbiter is gone from where the
 * installer put it (most likely an antivirus took it). The status says it (`bundled_missing`, with
 * `bundled_path`); companion.rs has the same words for its errors (`missing_message`).
 */

/** The first sentence, up to the path. */
export const MISSING_LEAD = "The TennoScope inside MyOrbiter is missing:";

/** What to do, after the path. */
export const MISSING_TAIL = "An antivirus may have removed it. Restore it from the antivirus's quarantine or allow it, then reopen MyOrbiter, or reinstall MyOrbiter.";

/** The whole message, the path as plain text. */
export const missingWords = (path: string) => `${MISSING_LEAD} ${path}. ${MISSING_TAIL}`;

/** The path to name when the copy inside MyOrbiter is missing, else null (a status from an older MyOrbiter side has no such field). */
export const missingPath = (st: { bundled_missing?: boolean; bundled_path?: string | null } | null | undefined): string | null =>
  st?.bundled_missing && st.bundled_path ? st.bundled_path : null;
