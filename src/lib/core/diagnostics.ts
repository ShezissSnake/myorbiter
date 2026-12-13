// Settings › Developer options, Copy diagnostics: a short text to pass on with a fault report.
// Only what is named here goes in: MyOrbiter's version and channel, TennoScope's health states
// (the states, not their messages), the sign-in scan's last counts line (counts only: any part
// that is not a plain count is left out), the game log read (the home folder as ~ and the account
// name as <user> elsewhere, done by the backend), the screen's size, and the system's name and
// kernel. No sign-in, player name or network address is read into it; the account name is hidden
// only where it is a whole folder name in the path (applog::path_for_diagnostics).

export interface DiagnosticsInput {
  /** versionLine(): "0.14.0 · Beta". */
  version: string;
  /** TennoScope's health, by part: only each state is copied. Null: no report from TennoScope. */
  health: Record<string, { state: string }> | null;
  /** TennoScope's last sign-in scan counts line, as its status gives it. */
  scan: string | null | undefined;
  /** The level TennoScope's own lines reach its log at, as its status gives it (left out when it doesn't). */
  readerLog: string | null | undefined;
  /** The game log read, with the home folder as ~ and the account name as <user> (diagnostics_env). */
  log: string | null;
  /** The screen, in device pixels. */
  screen: { width: number; height: number; scale: number } | null;
  os: string;
  kernel: string | null;
  arch: string;
}

/** A health state as TennoScope names them: lower-case words only, or "?" */
const stateWord = (s: unknown) => (typeof s === "string" && /^[a-z_]{1,24}$/.test(s) ? s : "?");

/**
 * The scan's counts line with only its counts: `[authorization]`, `name=<number|true|false>` and
 * the holes' `zero_reads=kind:a/b/c,…`. Any other part is left out, and how many is said.
 */
export function scanCounts(line: string | null | undefined): string | null {
  if (typeof line !== "string" || !line.trim()) return null;
  const kept: string[] = [];
  let left = 0;
  for (const part of line.trim().split(/\s+/)) {
    if (part === "[authorization]" || /^[a-z_]{1,32}=(\d{1,20}|true|false)$/.test(part) || /^zero_reads=[a-z_]{1,24}:\d{1,20}\/\d{1,20}\/\d{1,20}(,[a-z_]{1,24}:\d{1,20}\/\d{1,20}\/\d{1,20}){0,15}$/.test(part)) kept.push(part);
    else left++;
  }
  if (left) kept.push(`(${left} ${left === 1 ? "part" : "parts"} left out)`);
  return kept.join(" ");
}

/** The text Copy diagnostics puts on the clipboard. */
export function diagnosticsText(d: DiagnosticsInput): string {
  const lines = [`MyOrbiter ${d.version}`];
  if (d.health) {
    const parts = Object.keys(d.health)
      .filter((k) => /^[a-z_]{1,32}$/.test(k))
      .sort()
      .map((k) => `${k}=${stateWord(d.health![k]?.state)}`);
    lines.push(`TennoScope: ${parts.join(" ") || "no health states"}`);
  } else lines.push("TennoScope: no report");
  lines.push(`Sign-in scan: ${scanCounts(d.scan) ?? "none this run"}`);
  if (d.readerLog === "debug" || d.readerLog === "info") lines.push(`TennoScope logs at: ${d.readerLog}`);
  lines.push(`Game log: ${d.log ?? "not found"}`);
  lines.push(`Screen: ${d.screen ? `${Math.round(d.screen.width * d.screen.scale)}x${Math.round(d.screen.height * d.screen.scale)} (scale ${d.screen.scale})` : "?"}`);
  lines.push(`System: ${d.os}, ${d.arch}${d.kernel ? `, kernel ${d.kernel}` : ""}`);
  return lines.join("\n");
}
