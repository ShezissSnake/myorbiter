// The world state between reads: a new read merged over the last one, what has ended taken out,
// and a kept read restored at the next start. Pure; backend.ts reads the world state and
// re-exports these.
import type { Baro, BaroItem, DuviriCycle, Live, VaultTraderItem } from "./types";

/**
 * A new worldstate read over the last one: a part the new read lacks (null) keeps its last value,
 * for the parts that stay right for a while (Baro's visit, Varzia, the cycles, which count on from
 * there, the week's Sortie and Nightwave). Alerts, invasions and Darvo's deal don't: an old one
 * would mislead.
 */
const KEEP_LIVE = new Set(["fissures", "baro", "resurgence", "resurgenceExpiry", "cycles", "sortie", "archonHunt", "steelPath", "nightwave", "duviriCycle", "syndicates", "events", "archimedeas", "calendar", "descendia"]);
export function mergeLive(old: Live, next: Live, now = Date.now()): Live {
  const out = { ...next } as Record<string, unknown>;
  for (const [k, v] of Object.entries(old)) {
    if (!KEEP_LIVE.has(k)) continue;
    // Something with an end that has passed (last week's Circuit, yesterday's Teshin offer) isn't kept.
    const ends = k === "duviriCycle" ? circuitEnds(v as DuviriCycle) : v && typeof v === "object" && !Array.isArray(v) ? (v as { expiry?: string }).expiry : undefined;
    if (ends && Date.parse(ends) <= now) continue;
    const n = out[k];
    // Clocks by place: one the new read lacks (the game's own file has no Zariman clock) keeps
    // its last reading, which the page rolls forward.
    if (k === "cycles" && Array.isArray(n) && Array.isArray(v)) {
      const have = new Set((n as { key: string }[]).map((c) => c.key));
      out[k] = [...n, ...(v as { key: string }[]).filter((c) => !have.has(c.key))];
    } else if (n == null) out[k] = v;
  }
  return pruneLive(out as unknown as Live, now);
}

/**
 * The worldstate without what has ended: each fissure, alert, bounty rotation, Nightwave act,
 * Sortie, Baro's visit, Varzia's stock and Darvo's deal goes at its own end time, so a kept read
 * never shows something gone by. The clocks stay: the pages count them on from their last reading.
 * The same object when nothing has ended.
 */
export function pruneLive(live: Live, now = Date.now()): Live {
  const over = (end: string | undefined | null) => typeof end === "string" && Date.parse(end) <= now;
  const out: Live = { ...live };
  let changed = false;
  const list = <T extends { expiry?: string }>(k: "fissures" | "alerts" | "syndicates" | "events" | "archimedeas") => {
    const xs = live[k] as T[] | null | undefined;
    if (!Array.isArray(xs)) return;
    const kept = xs.filter((x) => !over(x?.expiry));
    if (kept.length !== xs.length) {
      (out as unknown as Record<string, unknown>)[k] = kept;
      changed = true;
    }
  };
  list("fissures");
  list("alerts");
  list("syndicates");
  list("events");
  list("archimedeas");
  for (const k of ["baro", "sortie", "archonHunt", "steelPath", "darvo", "nightwave", "calendar", "descendia"] as const) {
    if (over((live[k] as { expiry?: string } | null | undefined)?.expiry)) {
      out[k] = null;
      changed = true;
    }
  }
  // The Circuit's picks last the week; its expiry is only the current mood's end, two hours on.
  if (live.duviriCycle && over(circuitEnds(live.duviriCycle))) {
    out.duviriCycle = null;
    changed = true;
  }
  // Invasions kept from last time say nothing of when they end: an hour after that read, they go.
  if (live.invasions && live.invasionsAt != null && now - live.invasionsAt > 3_600_000) {
    out.invasions = null;
    out.invasionsAt = undefined;
    changed = true;
  }
  const nw = out.nightwave;
  if (nw && Array.isArray(nw.activeChallenges) && nw.activeChallenges.some((c) => over(c.expiry))) {
    out.nightwave = { ...nw, activeChallenges: nw.activeChallenges.filter((c) => !over(c.expiry)) };
    changed = true;
  }
  // Varzia's stock goes with its end: kept past it, Home would count down to a time gone by.
  if (over(live.resurgenceExpiry)) {
    out.resurgence = null;
    out.resurgenceExpiry = null;
    changed = true;
  }
  return changed ? out : live;
}

/** When the Circuit's weekly picks change: the Monday 00:00 UTC after the reading (its mood began two hours before its expiry). */
export function circuitEnds(c: DuviriCycle | null | undefined): string | undefined {
  if (!c) return undefined;
  const from = Date.parse(c.activation ?? "") || Date.parse(c.expiry) - 2 * 3_600_000;
  if (!Number.isFinite(from)) return undefined;
  const d = new Date(from);
  const days = (8 - d.getUTCDay()) % 7 || 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + days)).toISOString();
}

/** The worldstate as it was last read, kept for the next start. */
export interface SavedLive {
  at: number;
  live: Live;
}

/**
 * A kept worldstate read, with what has ended since taken out (see pruneLive). Invasions say
 * nothing of when they end, so they're kept only an hour; anything a day old isn't used at all.
 */
export function restoreLive(raw: unknown, now = Date.now()): SavedLive | null {
  const s = raw as SavedLive | null;
  if (!s || typeof s.at !== "number" || !s.live || typeof s.live !== "object" || now - s.at > 86_400_000 || s.at > now + 60_000) return null;
  // What the last read lacked or where it came from (Live.fissuresUnread, apiAnswered, fromGame) is
  // about that read, not the world: never brought back. Until a read since start, the list is said
  // as from an earlier read, and nothing is said of a source not asked yet.
  const { fissuresUnread: _unread, apiAnswered: _answered, fromGame: _fromGame, ...kept } = s.live;
  // Baro's and Varzia's stock as loadLive keeps it: a copy saved with an odd entry doesn't stop the collection.
  const live = pruneLive({ ...kept, resurgence: stockOf<VaultTraderItem>(s.live.resurgence), baro: baroOf(s.live.baro), invasions: s.live.invasions ?? null, invasionsAt: s.at }, now);
  return { at: s.at, live };
}

/**
 * Baro's or Varzia's stock, read or kept: the entries with a text path (the collection reads each
 * one's), the others left out; anything but a list is none.
 */
export function stockOf<T extends { uniqueName: string }>(x: unknown): T[] | null {
  return Array.isArray(x) ? x.filter((v): v is T => !!v && typeof v === "object" && typeof (v as T).uniqueName === "string") : null;
}
/** Baro's visit, while there is one: his stock as stockOf keeps it, none when it isn't a list. */
export function baroOf(x: unknown): Baro | null {
  if (!x || typeof x !== "object" || !(x as Baro).activation) return null;
  const { inventory, ...visit } = x as Baro;
  const stock = stockOf<BaroItem>(inventory);
  return stock ? { ...visit, inventory: stock } : visit;
}
