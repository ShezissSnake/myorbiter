// Why the inventory isn't being read, in MyOrbiter's own words, from every sign MyOrbiter has:
// TennoScope's status (whether it runs, why it gives no report), its report (the steps of its last
// inventory read, by their fixed codes), what the game's log says (signed in, and when), when
// MyOrbiter last asked for a read, and when the inventory on screen was read. One fault at most,
// the one that matters first. App.svelte shows it on the sidebar's Inventory line, the TennoScope
// button's dot, a banner over the pages, Sync, and once a game session as a notice;
// TennoscopeSheet.svelte shows it above the health list with TennoScope's own words under Details.
//
// TennoScope's messages are never the words: the status file can be written by any program of the
// player's, and its messages carry a process number and advice for one system. The words go by the
// step's `code` (TennoScope's bridge 1), else by the step and its state.
//
// The game at its login screen looks like a sign-in not found. So a sign-in not found (or not
// confirmed) counts as a fault only once the game's log says the player signed in two minutes
// ago and MyOrbiter asked TennoScope for a read since.

import type { AcquisitionStage, NoReportKind } from "../backend";
import { lostTailFor, lostWords, missingWords, type LostCopy } from "./tsMissing";

/** The status file's shape this MyOrbiter reads (TennoScope's `orbiter_bridge::BRIDGE`). */
export const BRIDGE = 1;
/** From TennoScope seen running to its first report (as the first start's wait, firstStart.ts). */
export const REPORT_GRACE_MS = 45_000;
/** From the game's log saying the player signed in to a sign-in not found counting as a fault. */
export const SIGN_IN_GRACE_MS = 120_000;
/** From MyOrbiter's ask for a read to its outcome counting (a failed read is quicker; a guess). */
export const ASK_GRACE_MS = 10_000;
/** From the ask to an inventory still from before this session counting as not read: the read, MyOrbiter's 20 s look for new data, and its reload. */
export const OLD_READ_GRACE_MS = 60_000;

export type FaultKind =
  | "no_program"
  | "gave_up"
  | "silent"
  | "stale"
  | "unreadable"
  | "clock"
  | "no_folder"
  | "other_version"
  | "game_lost"
  | "not_allowed"
  | "memory"
  | "sign_in"
  | "unconfirmed"
  | "two_sign_ins"
  | "server"
  | "too_large"
  | "format"
  | "no_items"
  | "old_read"
  | "unknown";

export interface FaultReport {
  game_running: boolean;
  setup: { access_mode: "companion" | "overlay" | "full" | null };
  health: { catalog?: { state: string; message: string } };
  acquisition_stages?: AcquisitionStage[];
  bridge?: number;
}

export interface FaultSigns {
  now: number;
  /** TennoScope's status: null before the first look, or outside the desktop app. */
  status: { supported: boolean; running: boolean; binary: string | null; /** The path of the TennoScope inside MyOrbiter when it is missing (core/tsMissing.ts). */ bundledMissing?: string | null; /** A build installed with a TennoScope has none at all (core/tsMissing.ts `lostCopy`). */ bundledLost?: LostCopy | null; gaveUp: boolean; noReport: NoReportKind | null; report: FaultReport | null; /** The TennoScope running is the one MyOrbiter started. */ ours?: boolean } | null;
  /** When TennoScope was first seen running, this run of it. */
  runningSince: number | null;
  /** When the game's log says the player signed in this session (ms); null when it hasn't. */
  signedInAt: number | null;
  /** When MyOrbiter last asked TennoScope to read the inventory (ms). */
  askedAt: number | null;
  /** When the inventory on screen was read (ms); null with none. */
  readAt: number | null;
  /** Linux's Yama ptrace_scope, when known. */
  ptraceScope: number | null;
}

export interface ReaderFault {
  kind: FaultKind;
  /** A few words: the sidebar's Inventory line, the panel's heading. */
  short: string;
  /** What is wrong and what the player can do. */
  words: string;
  /** The TennoScope button's dot. */
  tone: "bad" | "warn";
  /** Said on the sidebar's Inventory line. */
  sidebar: boolean;
  /** Said in the banner over the pages, while an inventory is on screen. */
  banner: boolean;
  /** Told once a game session under the bell. */
  notice: boolean;
  /** TennoScope's own words for it, for Details; null when it gave none. */
  details: string | null;
}

const REPORT_A_BUG = "Report a bug (Shift+F1)";
const UPDATE_FIRST = `Check for a MyOrbiter update (Settings, Updates); if there's none, ${REPORT_A_BUG}.`;

const WORDS: Record<FaultKind, { short: string; words: string; tone: "bad" | "warn" }> = {
  no_program: { short: "No TennoScope", words: "MyOrbiter can't find TennoScope, so nothing reads your inventory. Choose its program in Settings, TennoScope.", tone: "bad" },
  gave_up: { short: "TennoScope off", words: "TennoScope keeps stopping or won't start, and MyOrbiter has stopped starting it, so nothing reads your inventory. Start it from the TennoScope panel, which says why.", tone: "bad" },
  silent: { short: "No report", words: "TennoScope runs but doesn't answer MyOrbiter. Close a TennoScope you started yourself, and MyOrbiter starts its own.", tone: "warn" },
  stale: { short: "Not answering", words: `TennoScope has stopped answering. Restart MyOrbiter; if it happens again, ${REPORT_A_BUG}.`, tone: "bad" },
  unreadable: { short: "Report unreadable", words: "MyOrbiter can't read TennoScope's report. It may be a TennoScope of another version: Settings, TennoScope, Program, Find it uses the one inside MyOrbiter.", tone: "bad" },
  clock: { short: "Clock changed", words: "TennoScope's last report is dated ahead of this computer's clock, which was set back. This clears by itself in a few seconds.", tone: "warn" },
  no_folder: { short: "No shared folder", words: `MyOrbiter and TennoScope have no private folder to share files in, so they can't talk. ${REPORT_A_BUG}.`, tone: "bad" },
  other_version: { short: "Other version", words: "This TennoScope isn't the version MyOrbiter expects, so some of what it reads may be missing. Settings, TennoScope, Program, Find it uses the one inside MyOrbiter.", tone: "warn" },
  game_lost: { short: "Game lost", words: "TennoScope lost track of the game while reading your inventory. Sync again once Warframe is up.", tone: "bad" },
  not_allowed: { short: "Not allowed", words: "Your system won't let TennoScope read the game. Run TennoScope and Warframe as the same user, then Sync.", tone: "bad" },
  memory: { short: "Read failed", words: "TennoScope couldn't read the game's memory just now. Sync again; if it stays, restart Warframe.", tone: "bad" },
  sign_in: { short: "Sign-in not found", words: `TennoScope can't find your sign-in in the game, so your inventory isn't being read. A game update can cause this. ${UPDATE_FIRST}`, tone: "warn" },
  unconfirmed: { short: "Sign-in unconfirmed", words: "TennoScope found your sign-in but couldn't read enough of the game to confirm it. Sync again in a minute; if it stays, restart Warframe.", tone: "warn" },
  two_sign_ins: { short: "Two sign-ins", words: "TennoScope found more than one sign-in in the game and can't tell which is yours. Restart Warframe, sign in, then Sync.", tone: "bad" },
  server: { short: "Request failed", words: "TennoScope couldn't get your inventory from the game's servers. Check your connection and Sync again in a minute.", tone: "bad" },
  too_large: { short: "Too large", words: `Your inventory came back larger than TennoScope accepts. ${REPORT_A_BUG}.`, tone: "bad" },
  format: { short: "Unknown format", words: `Your inventory came in a format TennoScope doesn't know, most likely after a game update. ${UPDATE_FIRST}`, tone: "bad" },
  no_items: { short: "No item data", words: "TennoScope has no item list, so it can't read your inventory. It downloads the list when it starts: check your connection, then restart MyOrbiter.", tone: "bad" },
  old_read: { short: "Old read", words: "You're signed in, but your inventory was last read before this game session. Sync now; if no read comes, the TennoScope panel says what TennoScope is doing.", tone: "warn" },
  unknown: { short: "Read failed", words: `TennoScope couldn't read your inventory. Sync again; if it stays, ${REPORT_A_BUG}.`, tone: "bad" },
};

/** "silent" for the TennoScope MyOrbiter started itself: closing one the player started is no help. */
const SILENT_OURS = `The TennoScope MyOrbiter started runs but doesn't answer it. If you chose its program in Settings, it may be a build that doesn't talk to MyOrbiter: Settings, TennoScope, Program, Find it uses the one inside MyOrbiter. Otherwise restart MyOrbiter; if it happens again, ${REPORT_A_BUG}.`;

/** Linux, when its limit is what stops TennoScope (the first start's advice, firstStart.ts). */
const PTRACE_WORDS = "This system only lets a program read another one's memory if it started it, so TennoScope can't read the game. To allow it until you restart, run in a terminal: sudo sysctl kernel.yama.ptrace_scope=0. Then Sync.";

/** Kinds that aren't the inventory read failing, or that are said elsewhere already. */
const NOT_ON_SIDEBAR: FaultKind[] = ["clock", "other_version"];
/** TennoScope absent, stopped or not answering: the sidebar, the dot and the panel say it, not a banner on every page. */
const NO_BANNER: FaultKind[] = ["clock", "other_version", "no_program", "gave_up", "silent"];
/** The first start and the panel say these; gave_up has its own notice (tennoscopeStore.svelte.ts). */
const NO_NOTICE: FaultKind[] = ["clock", "silent", "gave_up", "no_program", "old_read"];
/** Codes that are no fault: the game not up (yet). */
const NOT_A_FAULT = ["ready", "game_not_running", "launcher_running"];

/** A step's diagnostic, by TennoScope's fixed code. */
const BY_CODE: Record<string, FaultKind> = {
  process_discovery_failed: "game_lost",
  memory_permission_denied: "not_allowed",
  memory_read_failed: "memory",
  authorization_not_found: "sign_in",
  authorization_unconfirmed: "unconfirmed",
  authorization_ambiguous: "two_sign_ins",
  inventory_request_failed: "server",
  inventory_response_too_large: "too_large",
  snapshot_invalid: "format",
};

/** What a step that went wrong says: by its code, else (a TennoScope before bridge 1) by the step and state. */
export function stageKind(s: AcquisitionStage): FaultKind | null {
  if (s.state !== "failed" && s.state !== "degraded") return null;
  if (s.code && NOT_A_FAULT.includes(s.code)) return null;
  if (s.code && Object.hasOwn(BY_CODE, s.code)) return BY_CODE[s.code];
  if (s.stage === "game_discovery") return "game_lost";
  if (s.stage === "memory_permission") return "memory";
  if (s.stage === "authorization_discovery") return s.state === "degraded" ? "sign_in" : "two_sign_ins";
  if (s.stage === "endpoint_fetch") return "server";
  if (s.stage === "schema_validation") return "format";
  return "unknown";
}

/** The last read's steps are there and every one went fine. */
const allReady = (stages: AcquisitionStage[] | undefined) => !!stages?.length && stages.every((x) => x.state === "ready");

function make(kind: FaultKind, s: FaultSigns, details: string | null = null): ReaderFault {
  const w = WORDS[kind];
  const gone = kind === "no_program" ? s.status?.bundledMissing : null;
  const lost = kind === "no_program" && !gone ? s.status?.bundledLost : null;
  const words = kind === "not_allowed" && s.ptraceScope ? PTRACE_WORDS : kind === "silent" && s.status?.ours ? SILENT_OURS : gone ? missingWords(gone) : lost ? lostWords(lost) : w.words;
  return { kind, short: gone || lost ? "TennoScope missing" : w.short, words, tone: w.tone, sidebar: !NOT_ON_SIDEBAR.includes(kind), banner: !NO_BANNER.includes(kind), notice: !NO_NOTICE.includes(kind), details: details ? details.slice(0, 300) : null };
}

/**
 * Signed in long enough and asked since: from here a read that fails or doesn't come is a fault,
 * not the game still at its login screen. `after`: how long after the ask.
 */
function overdue(s: FaultSigns, after: number): boolean {
  const at = s.signedInAt;
  if (at == null || s.askedAt == null) return false;
  return s.now >= at + SIGN_IN_GRACE_MS && s.askedAt >= at && s.now >= s.askedAt + after;
}

/** Why the inventory isn't being read, or null when nothing is wrong (or not yet). */
export function readerFault(s: FaultSigns): ReaderFault | null {
  const st = s.status;
  if (!st || !st.supported) return null;
  if (!st.running) {
    // Not running for a moment (being started, or started again) isn't news; not found, or
    // given up on, is.
    if (!st.binary) return make("no_program", s);
    if (st.gaveUp) return make("gave_up", s);
    return null;
  }
  const r = st.report;
  if (!r) {
    if (st.noReport === "ahead") return make("clock", s);
    if (s.runningSince == null || s.now < s.runningSince + REPORT_GRACE_MS) return null;
    if (st.noReport === "stale") return make("stale", s);
    if (st.noReport === "unreadable") return make("unreadable", s);
    if (st.noReport === "no_folder") return make("no_folder", s);
    return make("silent", s);
  }
  // Only in Full mode is the inventory read at all; out of it, the read isn't due.
  if (r.setup.access_mode === "full" && r.game_running) {
    const failed = (r.acquisition_stages ?? []).find((x) => stageKind(x) != null);
    if (failed) {
      const kind = stageKind(failed)!;
      const waiting = (kind === "sign_in" || kind === "unconfirmed") && !overdue(s, ASK_GRACE_MS);
      if (!waiting) return make(kind, s, failed.message);
    } else if (r.health.catalog?.state === "failed") return make("no_items", s, r.health.catalog.message);
    // Every step ready: a read in this game run worked and is only not loaded yet, so not an old read.
    else if (s.readAt != null && s.signedInAt != null && s.readAt < s.signedInAt && !allReady(r.acquisition_stages) && overdue(s, OLD_READ_GRACE_MS)) return make("old_read", s);
  }
  if (r.bridge !== BRIDGE) return make("other_version", s);
  return null;
}

/**
 * The TennoScope panel's "doesn't talk to MyOrbiter" warning: a TennoScope that runs and gives no
 * report, as a build that never writes one (no file, or only an old one's) shows, once it has had
 * `REPORT_GRACE_MS` to write its first (as readerFault waits). Not for the copy inside MyOrbiter
 * that MyOrbiter started: that is the patched build, and its silence is readerFault's "silent".
 */
export function unpatchedShown(s: { now: number; running: boolean; hasReport: boolean; noReport: NoReportKind | null; runningSince: number | null; ours: boolean; bundled: boolean }): boolean {
  if (!s.running || s.hasReport) return false;
  // A report that is there but stale, unreadable or out of reach is said as that (readerFault), not as a build that never reports.
  if (s.noReport != null && s.noReport !== "no_file" && s.noReport !== "gone") return false;
  if (s.runningSince == null || s.now < s.runningSince + REPORT_GRACE_MS) return false;
  return !(s.ours && s.bundled);
}

/**
 * That warning's words, by how the TennoScope that doesn't talk came to be running (the status
 * MyOrbiter's side gives). Find it is only there for a chosen program. Choosing a program and
 * forgetting the choice both stop nothing: either way takes a restart of MyOrbiter, and with a
 * program chosen the one running may still be another, which the status doesn't tell apart. The
 * restart after a choice is said here and not in `lostTailFor`, which also serves where nothing
 * runs. `bundled`: what MyOrbiter finds now is the copy inside it; `bundled_expected`: the build
 * was installed with one.
 */
export function unpatchedWords(st: { started_by_myorbiter?: boolean; custom?: string | null; bundled?: boolean; bundled_expected?: boolean }, windows: boolean): string {
  const so = "so MyOrbiter can't show its state or read the reward cards.";
  if (!st.started_by_myorbiter) return `This TennoScope was started outside MyOrbiter and can't talk to it, ${so} Close it, so MyOrbiter can start TennoScope itself.`;
  if (st.custom?.trim()) return `The TennoScope running can't talk to MyOrbiter, ${so} If you have just chosen another program in Settings, restart MyOrbiter to use it. To go back to the one ${st.bundled_expected ? "inside MyOrbiter" : "MyOrbiter finds"}, press Find it (Settings, TennoScope, Program), then restart MyOrbiter.`;
  if (st.bundled) return `The TennoScope running can't talk to MyOrbiter, ${so} Restart MyOrbiter to go back to the one inside it.`;
  if (st.bundled_expected) return `MyOrbiter can't find the TennoScope that comes with it, and the one it started instead can't talk to it, ${so} ${lostTailFor(windows)} After choosing a program there, restart MyOrbiter.`;
  return `The TennoScope MyOrbiter found on this computer can't talk to it, ${so} An installed MyOrbiter comes with one that can, or choose another program in Settings, TennoScope, then restart MyOrbiter.`;
}

/**
 * Sync's early end: the fault that holds `ASK_GRACE_MS` after its ask, as of then, or null to
 * keep waiting for the read. A sign-in not found counts from this ask.
 */
export function syncFault(s: FaultSigns, asked: number): ReaderFault | null {
  if (s.now < asked + ASK_GRACE_MS) return null;
  const f = readerFault({ ...s, askedAt: asked });
  return f && f.banner && f.kind !== "old_read" ? f : null;
}

/** When the game's log says the player signed in (ms): its session's start plus the uptime at the line. */
export function signedInAt(m: { session_start?: number | null; signed_in?: number | null } | null): number | null {
  if (m?.session_start == null || m.signed_in == null) return null;
  return (m.session_start + m.signed_in) * 1000;
}
