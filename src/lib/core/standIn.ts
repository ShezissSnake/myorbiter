// Stand-ins for TennoScope in the browser's demo (npm run dev:demo), to see and picture each state
// of the first start without a real account or a real TennoScope. Chosen by a key in the demo
// browser's own storage (`orbiter-demo-tennoscope`), which only the help pictures' script and a
// developer set; the desktop app never reads it (backend.ts asks only when not in Tauri).

import type { TennoscopeReport, TennoscopeStatus } from "../backend";

export const STAND_IN_KEY = "orbiter-demo-tennoscope";
/** "1": the demo's update channels as a new channel has them: Stable and Beta empty, Experimental with this build. */
export const EMPTY_CHANNEL_KEY = "orbiter-demo-empty-channel";
/**
 * "1": the start goes as the desktop app's does after it moved a damaged settings file aside
 * (`read_settings` in src-tauri/src/settings.rs): no settings, not a new install, and this name for the moved file.
 */
export const DAMAGED_SETTINGS_KEY = "orbiter-demo-damaged-settings";
export const DAMAGED_SETTINGS_NAME = "settings.json.broken-1793814960";

export type StandIn =
  /** Starts, and never writes a report. */
  | "silent"
  /** Reports Overlay mode, and turns every request for Full mode down. */
  | "refuses"
  /** Full mode, the game running, at its login screen. */
  | "signin"
  /** Full mode, signed in, reading the inventory (and never done). */
  | "reading"
  /** Read the inventory, and MyOrbiter can't load it: its data folder misses a file. */
  | "unloaded"
  /** The demo's inventory on screen, and TennoScope's next read failed: a format it doesn't know (core/readerFault.ts). */
  | "readfails";

export const STAND_INS: readonly StandIn[] = ["silent", "refuses", "signin", "reading", "unloaded", "readfails"];

/** The stand-ins that leave the demo's data folder as it is: an inventory on screen. */
export const standInKeepsData = (kind: StandIn) => kind === "readfails";

export const isStandIn = (x: unknown): x is StandIn => typeof x === "string" && (STAND_INS as readonly string[]).includes(x);

const health = (state: string, message: string) => ({ state, message, last_success: null }) as TennoscopeReport["health"]["game_reader"];

/** The status the stand-in gives at `now`. */
export function standInStatus(kind: StandIn, now: number): TennoscopeStatus {
  const base: TennoscopeStatus = { binary: "/opt/myorbiter/tennoscope/TennoScope.AppImage", custom: null, bundled: true, bundled_path: "/opt/myorbiter/tennoscope/TennoScope.AppImage", bundled_missing: false, supported: true, running: true, started_by_myorbiter: true, report: null, restart: { tries: 0, gave_up: false, retry_in_ms: null } };
  if (kind === "silent") return base;
  const ready = health("ready", "Ready");
  const full = kind !== "refuses";
  const game = kind !== "refuses";
  const reader = kind === "readfails" ? health("failed", "inventory snapshot was invalid") : kind === "signin" ? health("degraded", "inventory authorization was not found") : kind === "unloaded" ? health("ready", "Inventory synchronized from warframe-memory") : kind === "reading" ? health("ready", "Warframe process connected") : health("idle", "Warframe is not running");
  const report: TennoscopeReport = {
    at: now,
    pid: 4242,
    bridge: 1,
    game_running: game,
    health: { game_reader: reader, log_monitor: ready, capture: ready, catalog: health("ready", "Item data up to date"), market: ready, collection_prices: ready, database: ready, market_account: health("idle", "Not signed in") },
    market: { link: "unlinked", backing: null, presence: { status: null, wanted: null, auto: false } },
    setup: { setup_complete: true, access_mode: full ? "full" : "overlay", desktop_capture_action_available: false },
    last_error: kind === "refuses" ? { at: now - 1000, message: "access mode is already changing" } : null,
    foundry: null,
    foundry_ready: null,
  };
  if (kind === "unloaded") Object.assign(report, { mastery_rank: 22 });
  if (kind === "readfails") {
    const ok = (stage: string) => ({ stage, state: "ready" as const, code: "ready", message: "Ready" });
    // Where TennoScope writes them (tsReport.ts takes them to the report's top).
    (report.health as Record<string, unknown>).acquisition_stages = [ok("game_discovery"), ok("memory_permission"), ok("authorization_discovery"), ok("endpoint_fetch"), { stage: "schema_validation", state: "failed", code: "snapshot_invalid", message: "inventory snapshot was invalid" }];
  }
  return { ...base, report };
}

/** What loading the stand-in's data folder fails with: nothing read yet, or the file it misses. */
export function standInLoadError(kind: StandIn): string {
  return kind === "unloaded"
    ? "not found at ~/.local/share/io.github.deftera186.tennoscope/catalog/catalog-generation.json: TennoScope hasn't written it yet"
    : "not found at ~/.local/share/io.github.deftera186.tennoscope/tennoscope.sqlite3: TennoScope hasn't written it yet";
}

/** Whether the game's log says the player signed in, for the stand-in. */
export const standInSignedIn = (kind: StandIn) => kind === "reading" || kind === "unloaded" || kind === "readfails";
