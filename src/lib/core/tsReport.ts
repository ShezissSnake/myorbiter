// TennoScope's report, checked once where it comes in (tennoscopeStore.svelte.ts), before any page
// reads it. The Rust side passes any report with a time and a live process (companion.rs); a
// TennoScope of another version may write another shape. The sidebar's status, the setup steps
// and the TennoScope panel read `setup`, `health` and `game_running` without a check, so a report
// without them is taken as no report ("runs but doesn't answer"), and a health component it
// doesn't name, or names in another shape, reads as not known.
//
// The account's facts (foundry, mastery rank, wallet, rivens, imprints, gear, the Helminth's list)
// are written into the saved game by App.svelte and go on into the collection's build. Each is
// passed on only in the shape the page reads it in, as TennoScope writes it (its `bridge_status`);
// one in another shape is left out whole, as a TennoScope that hasn't read the inventory yet
// leaves it out, so what was saved from the last good read stays. A list is never passed with
// some of its rows dropped: a riven missing from the list loses its saved history, and a modular
// build missing from the gear list would count as not built. A copy of gear with a part in another
// shape is passed without that part and marked (`odd`), so it reads as not known and the other
// copies stay up to date; a row without a path is no copy, and leaves the list out whole. The gear
// is saved with the time of the inventory read it came from, so a list that stayed while the
// inventory went on is told from one that goes with it (model.ts, gearIsOld).
// Imprints are the one list taken as it comes, whatever its rows: their readers skip a row that
// isn't one, and nothing saved hangs on a row. Of `snapshot`, only the read's time is passed
// (`read_at`). A field left out is named in the app's log, by its key only, once a run
// (`noteLeftOut`).

import { logLine, type AcquisitionStage, type GameState, type Health, type HealthState, type NoReportKind, type TennoscopeReport, type TennoscopeStatus } from "../backend";
import { gearIsOld } from "./model";
import type { GearCopy } from "./notNeeded";
import { recordRivens } from "./rivens";
import { FEATURE, neverUsed } from "./usedCopy";

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => !!x && typeof x === "object" && !Array.isArray(x);
const fine = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
/** A count: a whole number, 0 or more (a riven's cycles index the Kuva costs). */
const count = (x: unknown) => Number.isInteger(x) && (x as number) >= 0;
/** A time a date can hold (ms): the Foundry, Home, Mastery and the side panel format it as one. */
const when = (x: unknown) => fine(x) && Math.abs(x) <= 8.64e15;
const str = (x: unknown): x is string => typeof x === "string";
/** A list whose every row is `ok`. */
const every = (x: unknown, ok: (row: unknown) => boolean): x is unknown[] => Array.isArray(x) && x.every(ok);
/** A row of a fixed length, each place checked by its own test. */
const tuple = (x: unknown, ...ok: ((v: unknown) => boolean)[]) => Array.isArray(x) && x.length === ok.length && ok.every((f, i) => f(x[i]));
/** An optional key: absent, or in its shape. `orNull`: null passes too (the page reads it with `??`). */
const opt = (x: Obj, k: string, ok: (v: unknown) => boolean, orNull = false) => !(k in x) || x[k] === undefined || (orNull && x[k] === null) || ok(x[k]);

/** The components the TennoScope panel lists, and the rest the report carries. */
const HEALTH_KEYS = ["game_reader", "log_monitor", "capture", "catalog", "market", "collection_prices", "database", "market_account"] as const;
const STATES: HealthState[] = ["ready", "idle", "degraded", "failed"];
const MODES = ["companion", "overlay", "full"] as const;
const PRESENCE = ["online", "ingame", "invisible"];
const NO_REPORT: NoReportKind[] = ["no_folder", "no_file", "unreadable", "stale", "ahead", "gone"];

function healthOf(x: unknown): Health {
  if (isObj(x) && STATES.includes(x.state as HealthState) && typeof x.message === "string") return { state: x.state as HealthState, message: x.message, last_success: typeof x.last_success === "string" ? x.last_success : null };
  return { state: "unknown", message: "This TennoScope doesn't report it", last_success: null };
}

/** A riven stat as the game stores it (`parseRiven`, `rivenName` read both). */
const rivenStat = (s: unknown) => isObj(s) && str(s.Tag) && fine(s.Value);
/** A riven's fingerprint: the game's own object, open to keys of its own; those the page reads in their shape. */
const fingerprint = (fp: unknown) =>
  isObj(fp) &&
  opt(fp, "buffs", (v) => every(v, rivenStat), true) &&
  opt(fp, "curses", (v) => every(v, rivenStat), true) &&
  ["lvl", "lvlReq"].every((k) => opt(fp, k, fine, true)) &&
  opt(fp, "rerolls", count, true) &&
  ["compat", "pol"].every((k) => opt(fp, k, str, true));
/**
 * A riven's id keys its saved history (`recordRivens`, `hist[raw.id]`): an id every object already
 * has as a key ("constructor", "__proto__") would read the object's own member there, not a list.
 */
const rivenId = (id: unknown) => str(id) && !(id in Object.prototype);
const riven = (r: unknown) => isObj(r) && str(r.type) && rivenId(r.id) && fingerprint(r.fp) && opt(r, "pending", fingerprint, true);

/** The optional parts of a copy of gear, each in the shape the page reads it in. */
const COPY_PARTS: Record<string, (v: unknown) => boolean> = {
  s: str,
  m: (v) => every(v, str),
  x: fine,
  pol: (v) => every(v, (row) => tuple(row, fine, str)),
  shards: (v) => every(v, (row) => tuple(row, fine, (c) => c === null || str(c), str)),
  ab: (v) => every(v, (row) => tuple(row, fine, str, fine)),
};
/** A copy of gear as TennoScope writes it (`GearCopy`): its optional parts only when it has them. */
const gearCopy = (g: unknown) => isObj(g) && str(g.type) && fine(g.f) && fine(g.p) && Object.entries(COPY_PARTS).every(([k, ok]) => opt(g, k, ok));

/** A copy with a part in another shape: what of it reads, marked. A build whose parts don't read has none. */
function oddOf(g: Obj): GearCopy {
  const out: Obj = { ...g, f: fine(g.f) ? g.f : 0, p: fine(g.p) ? g.p : 0 };
  for (const [k, ok] of Object.entries(COPY_PARTS)) if (!opt(g, k, ok)) delete out[k];
  if (!opt(g, "m", COPY_PARTS.m)) out.m = [];
  return { ...(out as unknown as GearCopy), odd: true };
}

/** The gear list: as it came when every copy reads, else with the others marked; undefined when it is no list of copies. */
function gearList(v: unknown, note: (key: string) => void): GearCopy[] | undefined {
  if (every(v, gearCopy)) return v as GearCopy[];
  if (!every(v, (g) => isObj(g) && str(g.type))) return undefined;
  note("gear, part of a copy");
  return v.map((g) => (gearCopy(g) ? (g as GearCopy) : oddOf(g as Obj)));
}

const used = (c: GearCopy) => neverUsed(c) === false;
const withIncarnon = (c: GearCopy) => (c.f & FEATURE.INCARNON) !== 0;
/** Two reads of a copy with the same on it. */
const alike = (a: GearCopy, b: GearCopy) => a.f === b.f && a.p === b.p && (a.x ?? 0) === (b.x ?? 0);

/**
 * A gear list with what was last known of the copies that didn't read whole. Neither a use nor an
 * Incarnon Genesis goes away again, so of each path as many copies are used as were, and as many
 * have an Incarnon: the ones the readable copies don't account for are among the others. The two are
 * counted apart: a used copy says nothing of where an Incarnon went.
 */
function withLastKnown(gear: GearCopy[], saved: readonly GearCopy[] | null): GearCopy[] {
  if (!saved || !gear.some((c) => c.odd)) return gear;
  const out = [...gear];
  for (const type of new Set(gear.filter((c) => c.odd).map((c) => c.type))) {
    const was = saved.filter((c) => c.type === type);
    const read = gear.filter((c) => c.type === type && !c.odd);
    const odd = gear.flatMap((c, i) => (c.odd && c.type === type ? [i] : []));
    // The first `n` of the odd ones, those that show it themselves before the others; in the list's
    // order, so the same report gives the same list again.
    const first = (n: number, shows: (c: GearCopy) => boolean) => [...odd.filter((i) => shows(gear[i])), ...odd.filter((i) => !shows(gear[i]))].slice(0, n).sort((a, b) => a - b);

    const left = was.filter(used);
    // Each readable used copy is one of those: the one it was saved as, else any.
    const changed = read.filter(used).filter((c) => {
      const at = left.findIndex((w) => alike(w, c));
      if (at >= 0) left.splice(at, 1);
      return at < 0;
    });
    left.splice(0, changed.length);
    first(left.length, used).forEach((i, n) => {
      const c = out[i];
      const w = left[n];
      const x = Math.max(c.x ?? 0, w.x ?? 0);
      out[i] = { ...c, f: c.f | (w.f & ~FEATURE.INCARNON), p: Math.max(c.p, w.p), ...(x > 0 ? { x } : {}) };
    });

    const incarnons = Math.max(0, was.filter(withIncarnon).length - read.filter(withIncarnon).length);
    for (const i of first(incarnons, withIncarnon)) out[i] = { ...out[i], f: out[i].f | FEATURE.INCARNON };
  }
  return out;
}

/** The report is written every 3 s: by this long after an inventory read, one with that read's gear is there. */
const REPORT_WRITTEN_MS = 4_000;
/**
 * How long until the report is worth asking for (ms), when an inventory read lands and the gear list
 * is from before it; null when the list goes with it. The report's own check comes only every 15 s.
 */
export const askReportIn = (g: Pick<GameState, "gear" | "gearAt">, inventoryAt: number | null, now: number): number | null =>
  inventoryAt != null && gearIsOld(g.gear, g.gearAt, inventoryAt) ? Math.min(REPORT_WRITTEN_MS, Math.max(0, inventoryAt * 1000 + REPORT_WRITTEN_MS - now)) : null;

const presence = (p: unknown) => p === null || PRESENCE.includes(p as string);
const market = (m: unknown) => isObj(m) && ["unlinked", "linked", "needs_relink"].includes(m.link as string) && (m.backing === null || m.backing === "keyring" || m.backing === "database") && isObj(m.presence) && presence(m.presence.status) && presence(m.presence.wanted) && typeof m.presence.auto === "boolean";

/**
 * The fields the page may read beyond the status, each with its shape. Null is TennoScope's own
 * "not read this run" for each of them and passes; anything else not in the shape is left out.
 */
const FIELDS: Record<string, (v: unknown) => boolean> = {
  pid: fine,
  market,
  foundry: (v) => v === null || (isObj(v) && Object.values(v).every(fine)),
  foundry_ready: (v) => v === null || every(v, (row) => tuple(row, str, when)),
  mastery_rank: (v) => v === null || fine(v),
  platinum: (v) => v === null || fine(v),
  credits: (v) => v === null || fine(v),
  endo: (v) => v === null || fine(v),
  rivens: (v) => v === null || every(v, riven),
  // The inventory's own rows, any list as it comes: the readers skip a row that isn't an object
  // (core/imprints.ts), and the saved game's loader keeps only those (backend.ts).
  imprints: (v) => v === null || Array.isArray(v),
  consumed_suits: (v) => v === null || every(v, str),
  // For Copy diagnostics: counts only (core/diagnostics.ts keeps only its counts again), and a level.
  sign_in_scan: (v) => v === null || (typeof v === "string" && v.length <= 1000),
  log_level: (v) => v === "debug" || v === "info",
  // The status file's shape (core/readerFault.ts tells another one apart).
  bridge: count,
};

/** A name TennoScope gives a step or a diagnostic: short, lower case. */
const word = (x: unknown) => str(x) && x.length <= 64;
/** One step of the last inventory read, as TennoScope writes it (`AcquisitionStageView`). */
const stage = (x: unknown) => isObj(x) && word(x.stage) && STATES.includes(x.state as HealthState) && opt(x, "code", word) && str(x.message) && x.message.length <= 1000;

/** Calls `log` with each key the first time it comes, and never again. */
export function onceEach(log: (key: string) => void): (key: string) => void {
  const seen = new Set<string>();
  return (key) => {
    if (seen.has(key)) return;
    seen.add(key);
    log(key);
  };
}

/** A field left out, in the app's log: its key only, never its value, once a run. */
export const noteLeftOut = onceEach((key) => logLine("warn", "tennoscope", `report: "${key}" left out, not in the shape MyOrbiter reads`));

/**
 * The report as the page may read it, or null when it lacks what the page reads. `note` hears the
 * key of each field left out.
 */
export function reportOf(raw: unknown, note: (key: string) => void = () => {}): TennoscopeReport | null {
  if (!isObj(raw) || !fine(raw.at) || typeof raw.game_running !== "boolean" || !isObj(raw.setup) || !isObj(raw.health)) return null;
  const setup = raw.setup;
  const h = raw.health;
  const e = raw.last_error;
  const out: Obj = { at: raw.at };
  for (const [k, ok] of Object.entries(FIELDS)) {
    if (!(k in raw)) continue;
    if (ok(raw[k])) out[k] = raw[k];
    else note(k);
  }
  if (raw.gear === null) out.gear = null;
  else if (raw.gear !== undefined) {
    const gear = gearList(raw.gear, note);
    if (gear) out.gear = gear;
    else note("gear");
  }
  if (isObj(raw.snapshot) && fine(raw.snapshot.observed_at)) out.read_at = raw.snapshot.observed_at;
  return {
    ...(out as unknown as TennoscopeReport),
    game_running: raw.game_running,
    setup: {
      setup_complete: setup.setup_complete === true,
      access_mode: MODES.find((m) => m === setup.access_mode) ?? null,
      desktop_capture_action_available: setup.desktop_capture_action_available === true,
    },
    health: Object.fromEntries(HEALTH_KEYS.map((k) => [k, healthOf(h[k])])) as TennoscopeReport["health"],
    ...stagesOf(h.acquisition_stages, note),
    last_error: isObj(e) && typeof e.at === "number" && typeof e.message === "string" ? { at: e.at, message: e.message } : null,
  };
}

/**
 * The steps of the last inventory read, whole or not at all (a step left out could be the one that
 * failed): each with its step, state and message, and its code where TennoScope gives one.
 */
function stagesOf(x: unknown, note: (key: string) => void): Pick<TennoscopeReport, "acquisition_stages"> {
  if (x === undefined) return {};
  if (!every(x, stage)) {
    note("health.acquisition_stages");
    return {};
  }
  return { acquisition_stages: x.map((r) => { const o = r as Obj; return { stage: o.stage as string, state: o.state as AcquisitionStage["state"], ...(str(o.code) ? { code: o.code } : {}), message: o.message as string }; }) };
}

/** A status check, its report checked. */
export function statusOf(raw: TennoscopeStatus | null): TennoscopeStatus | null {
  if (!raw) return raw;
  const report = raw.report == null ? null : reportOf(raw.report, noteLeftOut);
  // A report without what the page reads is one MyOrbiter can't read, as an unparsable file is.
  const why = raw.report == null ? (NO_REPORT.find((k) => k === raw.no_report) ?? null) : report == null ? "unreadable" : null;
  return (raw.no_report ?? null) === why ? { ...raw, report } : { ...raw, report, no_report: why };
}

/**
 * The account's facts from a checked report, written into the saved game (App.svelte's account
 * effect; saved with the settings so they outlive a TennoScope restart). A fact the report leaves
 * out, or gives as null, keeps what was saved. Each is set only when it changed, so the settings
 * aren't saved again for a report that brings nothing new.
 */
export function takeAccountFacts(g: GameState, r: TennoscopeReport) {
  if (r.foundry_ready && JSON.stringify(r.foundry_ready) !== JSON.stringify(g.foundryReady)) g.foundryReady = r.foundry_ready;
  if (r.mastery_rank != null && r.mastery_rank !== g.masteryRank) g.masteryRank = r.mastery_rank;
  if (r.platinum != null && r.platinum !== g.platinum) g.platinum = r.platinum;
  if (r.credits != null && r.credits !== g.credits) g.credits = r.credits;
  if (r.endo != null && r.endo !== g.endo) g.endo = r.endo;
  if (r.rivens && JSON.stringify(r.rivens) !== JSON.stringify(g.rivens)) g.rivens = r.rivens;
  if (r.imprints && JSON.stringify(r.imprints) !== JSON.stringify(g.imprints)) g.imprints = r.imprints;
  if (r.gear) {
    const gear = withLastKnown(r.gear, g.gear);
    if (JSON.stringify(gear) !== JSON.stringify(g.gear)) g.gear = gear;
    const at = r.read_at ?? null;
    if (at !== (g.gearAt ?? null)) g.gearAt = at;
  }
  if (r.consumed_suits && JSON.stringify(r.consumed_suits) !== JSON.stringify(g.consumedSuits)) g.consumedSuits = r.consumed_suits;
  if (r.rivens) {
    const hist = recordRivens(g.rivenHistory ?? {}, r.rivens);
    if (hist) g.rivenHistory = hist;
  }
}
