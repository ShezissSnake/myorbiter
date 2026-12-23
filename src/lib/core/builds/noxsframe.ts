// Builds from Nox's Frame (noxsframe.com), a fan-made build planner by Senjunox.
//
// The Rust side (src-tauri/src/noxsframe.rs) reads its public pages: GET only, one request every
// 3 s across MyOrbiter, each answer kept 7 days. This file maps what it reads to MyOrbiter's Build and
// decides when to read: only when the user opens builds for an item (its list, top-voted first),
// and one build's page only when the user opens that build. Never in the background, never for
// other items. A build already opened shows from the cache with no request.
//
// A Nox's Frame build is a whole loadout (frame, weapons, companion…) keyed by the game's unique
// names; MyOrbiter keeps the part for the item asked about. Paths not in MyOrbiter's catalog, Helminth
// abilities and shard stats it can't name, rivens and valence bonuses go into the build's note,
// never guessed.

import type { CatalogItem } from "../types";
import { gearKindOf, slotLayout } from "./gear";
import { normName } from "./match";
import type { BuildSource, SourceContext, SourcePermission } from "./source";
import { withinAge } from "./store";
import { newBuildId, polarityOf, SHARD_COLOURS, type Build, type BuildMod, type BuildShard, type BuildSourceRef, type GearKind, type Polarity, type ShardColour } from "./types";
import { cleanBlock, cleanLine, cutChars } from "../untrusted";

export const NOX_SITE = "Nox's Frame";
export const NOX_HOST = "noxsframe.com";
/** The terms, as read by hand. Ask Senjunox before MyOrbiter is distributed more widely. */
export const NOX_PERMISSION: Extract<SourcePermission, { kind: "terms" }> = {
  kind: "terms",
  host: NOX_HOST,
  note: "Terms (Nov 2026) forbid only automated mass requests; read on demand, cached, spaced; ask Senjunox before wider distribution",
  checked: "2026-11-03",
};
/** The setting (`settings.buildsFromNox`), for Settings and the Builds page. */
export const NOX_SETTING = {
  label: "Read builds from Nox's Frame",
  help: "When you open builds for an item, MyOrbiter reads that item's top-voted builds from noxsframe.com, a fan-made build planner, and a build's loadout when you open it. Nothing is read in the background or for other items. Each page is kept for a week, and MyOrbiter waits 3 seconds between reads.",
};
/** The site's game modes (its build tags), key → label, verbatim from its pages (Nov 2026). */
export const NOX_MODES: Record<string, string> = {
  allround: "All-round",
  starchart: "Star Chart",
  steelpath: "Steel Path",
  endurance: "Endurance",
  archimedea: "Archimedea",
  netracells: "Netracells",
  archon: "Archon Hunt",
  eidolon: "Eidolon Hunt",
  duviri: "Duviri / Circuit",
  farming: "Farming",
  speedrun: "Speedrun",
};

// ---------------------------------------------------------------- what the Rust side returns

/** One build on an item's list (`nox_item_builds`), in the site's order: top-voted first. */
export interface NoxListing {
  /** `<id>-<slug>`: what `nox_build` takes. */
  path: string;
  url: string;
  title: string;
  /** The build's main item, as the card names it. */
  item: string;
  author: string;
  votes: number | null;
  /** The card's date, "YYYY-MM-DD" (the site doesn't say if it's published or updated). */
  date: string | null;
  /** Game modes, as the site labels them ("Steel Path"). */
  tags: string[];
}

/** One build's page (`nox_build`). `build` is its decoded build code. */
export interface NoxPage {
  id: string;
  path: string;
  url: string;
  title: string | null;
  description: string | null;
  author: string | null;
  item: string | null;
  published: string | null;
  modified: string | null;
  votes: number | null;
  up: number | null;
  down: number | null;
  modes: string[];
  tags: string[];
  code: string;
  build: unknown;
}

/** An answer from the Rust side: from the network, or the cache (stale: older than a week, served because the network failed, with `error`). */
export interface NoxAnswer<T> {
  fetchedAt: number;
  fromCache: boolean;
  stale: boolean;
  error?: string;
  data: T;
}

/** The Tauri commands, behind an interface (backend.ts's `noxFetcher`; tests use a fake). */
export interface NoxFetcher {
  list(item: string, refresh?: boolean): Promise<NoxAnswer<NoxListing[]>>;
  /** `cachedOnly`: null when the page isn't kept, and never the network. */
  build(path: string, opts?: { refresh?: boolean; cachedOnly?: boolean }): Promise<NoxAnswer<NoxPage> | null>;
  /** A pasted build code's JSON (no network). */
  decode(code: string): Promise<unknown>;
}

// ---------------------------------------------------------------- checking what comes back

// What the Rust side returns is read from noxsframe.com's pages: third-party text. Each listing and
// page is checked here before anything shows it: a build's path is a plain segment, its link is
// always the build's page on noxsframe.com (built from the segment, whatever the page claimed),
// and every string is cleaned of hidden characters and capped (core/untrusted.ts).

/** A build's path segment (`<id>-<slug>`): letters, digits, `_` and `-` only, as the Rust side checks. */
export const isNoxSegment = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(s);
/** A build's page on Nox's Frame: the only Nox's Frame links MyOrbiter makes. */
export const noxBuildUrl = (segment: string): string => `https://${NOX_HOST}/builds/${segment}`;
/** Whether a URL is exactly a build's page on Nox's Frame. */
export const isNoxBuildUrl = (url: unknown): boolean => {
  if (typeof url !== "string") return false;
  const m = /^https:\/\/noxsframe\.com\/builds\/([^/?#]+)$/.exec(url);
  return !!m && isNoxSegment(m[1]);
};
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: unknown): string | null => (typeof v === "string" && DAY_RE.test(v) ? v : null);
const stamp = (v: unknown): string | null => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}([T ][\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/.test(v) ? v : null);
const count = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null);
const labels = (v: unknown, max = 12): string[] => (Array.isArray(v) ? [...new Set(v.map((t) => cleanLine(t, 40)).filter((t): t is string => !!t))].slice(0, max) : []);

/** One card of an item's list, checked; null when its path isn't a plain build segment. */
export function cleanNoxListing(v: unknown): NoxListing | null {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  if (!o || !isNoxSegment(o.path)) return null;
  const title = cleanLine(o.title, 200);
  if (!title) return null;
  return { path: o.path, url: noxBuildUrl(o.path), title, item: cleanLine(o.item, 80) ?? "", author: cleanLine(o.author, 80) ?? "", votes: count(o.votes), date: day(o.date), tags: labels(o.tags) };
}

/** A build's page, checked: its link rebuilt from `path`, its text cleaned and capped. */
export function cleanNoxPage(p: NoxPage, path: string): NoxPage {
  const segment = isNoxSegment(path) ? path : isNoxSegment(p.path) ? p.path : "";
  return {
    ...p,
    id: cleanLine(p.id, 40)?.replace(/[^A-Za-z0-9_-]/g, "") || segment.slice(0, 12),
    path: segment,
    url: segment ? noxBuildUrl(segment) : `https://${NOX_HOST}/builds`,
    title: cleanLine(p.title, 200),
    description: cleanBlock(p.description, 4000),
    author: cleanLine(p.author, 80),
    item: cleanLine(p.item, 80),
    published: stamp(p.published),
    modified: stamp(p.modified),
    votes: count(p.votes),
    up: count(p.up),
    down: count(p.down),
    modes: labels(p.modes).filter((m) => m in NOX_MODES),
    tags: labels(p.tags),
    code: typeof p.code === "string" ? p.code.slice(0, 20_000) : "",
  };
}

// ---------------------------------------------------------------- mapping

/** Nox's Frame's loadout sections, and the gear kind each is. */
const SECTIONS: [string, GearKind][] = [
  ["warframe", "warframe"],
  ["primary", "primary"],
  ["secondary", "secondary"],
  ["melee", "melee"],
  ["exalted", "exalted"],
  ["archgun", "archgun"],
  ["archmelee", "archmelee"],
  ["companion", "companion"],
  ["archwing", "archwing"],
  ["necramech", "necramech"],
];

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const int = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null);
const tail = (path: string) => path.split("/").pop() ?? path;

/** The items a decoded build code holds, by section: [section, unique name]. */
export function noxItems(raw: unknown): [string, string][] {
  const o = obj(raw);
  if (!o) return [];
  return SECTIONS.flatMap(([key]) => {
    const id = text(obj(o[key])?.itemId);
    return id ? [[key, id] as [string, string]] : [];
  });
}

/** The first paragraph of the author's text, short, for the note (the rest is on the site). */
function excerpt(s: string | null, max = 300): string | null {
  if (!s) return null;
  const first = s.split(/\n\s*\n/).map((p) => p.replace(/[#*_`>[\]]/g, "").replace(/\s+/g, " ").trim()).find((p) => p.length > 0);
  if (!first) return null;
  return cutChars(first, max) === first ? first : `${cutChars(first, max - 1).trimEnd()}…`;
}

export interface NoxMapped {
  build: Build;
  /** What MyOrbiter couldn't carry over or name (also in the build's note). */
  notes: string[];
}

export interface NoxMapOptions {
  /** The page it came from; without one (a pasted code) the source is "pasted". */
  page?: NoxPage | null;
  now?: number;
}

/**
 * The part of a decoded Nox's Frame build code for `item`, as a MyOrbiter Build; null when the code
 * has no section for it. Mods, arcanes and items are matched by path against the catalog;
 * anything not found goes into the note.
 */
export function noxToBuild(raw: unknown, item: CatalogItem, catalog: ReadonlyMap<string, CatalogItem>, opts: NoxMapOptions = {}): NoxMapped | null {
  const o = obj(raw);
  if (!o) return null;
  const found = SECTIONS.find(([key]) => obj(o[key])?.itemId === item.uniqueName);
  if (!found) return null;
  const [sectionKey, sectionKind] = found;
  const sec = obj(o[sectionKey]) as Obj;
  const kind: GearKind = sectionKind === "exalted" ? "exalted" : (gearKindOf(item) ?? sectionKind);
  const layout = slotLayout(kind, item);
  const notes: string[] = [];
  const unknownPolarities = new Set<string>();

  const pol = (v: unknown): Polarity | null => {
    const p = polarityOf(v);
    if (p == null && typeof v === "string" && v.trim()) unknownPolarities.add(v);
    return p;
  };
  /** A mod slot: the mod (matched by path, a mod in the catalog) and its polarity. */
  const slot = (v: unknown, where: string): { mod: BuildMod | null; polarity: Polarity | null } => {
    const s = obj(v);
    const polarity = pol(s?.polarity);
    const path = text(s?.modId);
    if (!path) return { mod: null, polarity };
    const c = catalog.get(path);
    if (!c || c.category !== "Mods") {
      notes.push(`${where}: ${c ? `${c.name} isn't a mod` : `${tail(path)} isn't in MyOrbiter's catalog`} (${path})`);
      return { mod: null, polarity };
    }
    const rank = int(s?.rank);
    return { mod: rank != null && rank >= 0 ? { path, rank } : { path }, polarity };
  };
  const arcane = (v: unknown): BuildMod | null => {
    const a = obj(v);
    const path = text(a?.arcaneId);
    if (!path) return null;
    const c = catalog.get(path);
    if (!c || c.category !== "Arcanes") {
      notes.push(`Arcane: ${c ? `${c.name} isn't an arcane` : `${tail(path)} isn't in MyOrbiter's catalog`} (${path})`);
      return null;
    }
    const rank = int(a?.rank);
    return rank != null && rank >= 0 ? { path, rank } : { path };
  };

  const b: Build = {
    id: opts.page ? `nox-${opts.page.id}-${kind}` : newBuildId(opts.now),
    item: item.uniqueName,
    kind,
    mods: [],
    arcanes: [],
    shards: [],
    source: (opts.page ? { url: opts.page.url, site: NOX_SITE } : "pasted") as BuildSourceRef,
    importedAt: opts.now ?? Date.now(),
  };
  const title = text(opts.page?.title) ?? text(o.name);
  if (title) b.title = cutChars(title, 120);

  const polarities: NonNullable<Build["polarities"]> = {};
  // The aura; a second one (Jade's) in a list with it, or under a key of its own. How the site writes
  // that one hasn't been seen, so it is told by what it holds, and one with no slot here is said.
  if (layout.aura) {
    const isSlot = (v: unknown) => !!text(obj(v)?.modId);
    const beside = Object.keys(sec).filter((k) => k !== "aura" && /aura/i.test(k)).flatMap((k) => sec[k]).filter(isSlot);
    const listed = Array.isArray(sec.aura) ? sec.aura : "aura" in sec ? [sec.aura] : [];
    const auras = [...listed, ...beside];
    if (auras.length) {
      const s = slot(auras[0], "Aura");
      if (s.mod) b.aura = s.mod;
      polarities.aura = s.polarity;
    }
    if (layout.aura2 && auras.length > 1) {
      const s = slot(auras[1], "Second aura");
      if (s.mod && s.mod.path === b.aura?.path) notes.push(`${catalog.get(s.mod.path)!.name} is set in both aura slots on Nox's Frame: kept once`);
      else if (s.mod) b.aura2 = s.mod;
      polarities.aura2 = s.polarity;
    }
    for (const v of auras.slice(layout.aura2 ? 2 : 1).filter(isSlot)) {
      const path = text(obj(v)?.modId)!;
      notes.push(`${catalog.get(path)?.name ?? tail(path)} left out: ${item.name} has ${layout.aura2 ? "2 aura slots" : "one aura slot"}`);
    }
  }
  for (const k of ["exilus", "stance"] as const) {
    if (!layout[k] || !(k in sec)) continue;
    const s = slot(sec[k], k === "exilus" ? "Exilus" : "Stance");
    if (s.mod) b[k] = s.mod;
    polarities[k] = s.polarity;
  }
  const slots = Array.isArray(sec.slots) ? sec.slots : [];
  const read = slots.map((v, i) => slot(v, `Slot ${i + 1}`));
  b.mods = Array.from({ length: layout.mods }, (_, i) => read[i]?.mod ?? null);
  polarities.mods = Array.from({ length: layout.mods }, (_, i) => read[i]?.polarity ?? null);
  const extra = read.slice(layout.mods).filter((s) => s.mod);
  if (extra.length) notes.push(`${extra.length} more mod${extra.length > 1 ? "s" : ""} than MyOrbiter has slots for here, left out`);
  const anyPolarity = [polarities.aura, polarities.aura2, polarities.exilus, polarities.stance, ...polarities.mods].some((p) => p != null);
  if (anyPolarity) b.polarities = polarities;
  if (unknownPolarities.size) notes.push(`Polarities MyOrbiter doesn't know: ${[...unknownPolarities].join(", ")}`);

  const arcanes = Array.isArray(sec.arcanes) ? sec.arcanes : "arcane" in sec ? [sec.arcane] : [];
  const kept = arcanes.map(arcane).filter((a): a is BuildMod => !!a);
  b.arcanes = kept.slice(0, layout.arcanes);
  if (kept.length > layout.arcanes) notes.push(`${kept.length - layout.arcanes} more arcane${kept.length - layout.arcanes > 1 ? "s" : ""} than MyOrbiter has slots for here, left out`);

  // Archon shards: colour and Tauforged. The stat is Nox's Frame's number for it, which MyOrbiter can't name yet.
  if (Array.isArray(sec.shards)) {
    const stats: string[] = [];
    for (const v of sec.shards) {
      const s = obj(v);
      const colour = text(s?.color)?.toLowerCase();
      if (!colour) continue;
      if (!SHARD_COLOURS.includes(colour as ShardColour)) {
        notes.push(`Archon shard colour MyOrbiter doesn't know: ${colour}`);
        continue;
      }
      const shard: BuildShard = { colour: colour as ShardColour, tauforged: s?.tauforged === true };
      b.shards.push(shard);
      if (int(s?.stat) != null) stats.push(`${colour}${shard.tauforged ? " (Tauforged)" : ""} #${int(s?.stat)}`);
    }
    b.shards = b.shards.slice(0, 5);
    if (stats.length) notes.push(`Shard stats, as Nox's Frame numbers them (MyOrbiter can't name them yet): ${stats.join(", ")}`);
  }

  // The Helminth: the ability it replaces is the frame's own (by slot); the subsumed ability is
  // Nox's Frame's id, named only if it is plainly one of the catalog's ability names.
  const helminth = obj(sec.helminth);
  const abilityId = text(helminth?.ability);
  if (abilityId) {
    const slotIndex = int(helminth?.slot);
    const replaces = slotIndex != null ? item.abilities?.[slotIndex]?.name : undefined;
    // The site's ids run the words together ("BrokenRotAbility"): compared with the spaces taken out.
    const bare = (s: string) => normName(s).replace(/ /g, "");
    const wanted = bare(abilityId.replace(/Ability$/, ""));
    let named: string | undefined;
    for (const c of catalog.values()) {
      const hit = wanted ? c.abilities?.find((a) => bare(a.name) === wanted) : undefined;
      if (hit) {
        named = hit.name;
        break;
      }
    }
    if (named && replaces) b.helminth = { ability: named, replaces };
    else notes.push(`Helminth: ${named ?? `Nox's Frame's ability "${abilityId}"`} replaces ${replaces ?? `ability ${slotIndex != null ? slotIndex + 1 : "?"}`} (MyOrbiter can't name the ability yet)`);
    if (helminth?.offense != null || helminth?.utility != null) notes.push("Helminth invigorations are set on Nox's Frame (not carried over)");
  }

  const doubler = typeof sec.reactor === "boolean" ? sec.reactor : typeof sec.catalyst === "boolean" ? sec.catalyst : null;
  if (doubler != null) b.catalyst = doubler;
  if (int(sec.formaBudget) != null) notes.push(`Forma budget set on Nox's Frame: ${int(sec.formaBudget)}`);
  if (sec.riven != null) notes.push("Uses a riven mod (not carried over)");
  if (sec.valence != null) notes.push("A valence bonus is set on Nox's Frame (not carried over)");

  const page = opts.page;
  if (page) {
    const author = text(page.author);
    if (author) b.author = cutChars(author, 80);
    if (page.votes != null) b.votes = page.votes;
    const when = Date.parse(page.modified ?? page.published ?? "");
    if (Number.isFinite(when)) b.updatedAt = when;
  }
  const tags = page?.tags?.length ? page.tags : [];
  if (tags.length) b.tags = [...new Set(tags)].slice(0, 12);

  const author = excerpt(page?.description ?? text(o.notes));
  const note = [...notes, ...(author ? [`Author's notes: ${author}${page ? " (more on Nox's Frame)" : ""}`] : [])].join("\n");
  if (note) b.note = cutChars(note, 4000);
  return { build: b, notes };
}

// ---------------------------------------------------------------- reading on demand

const DAY = 86_400_000;
/** At most this many builds listed for an item: the most voted among those within the age limit (and as many older ones, for "show"). */
export const NOX_LISTED = 5;

export interface NoxListed extends NoxListing {
  /** Its page is kept: opening it needs no request. */
  opened: boolean;
}

export interface NoxListResult {
  /** The most voted within the age limit (NOX_LISTED at most), then the most voted older ones (as many), for "show". */
  entries: NoxListed[];
  /** Every card the list holds, most voted first: the Builds page picks its own from these (noxTopListed) as the age box changes. */
  all: NoxListed[];
  /** Left out by the age filter (settings.buildsMaxAgeDays), by the card's date. */
  hiddenByAge: number;
  fetchedAt: number;
  fromCache: boolean;
  stale: boolean;
  error?: string;
}

export interface NoxOpened extends NoxMapped {
  fetchedAt: number;
  fromCache: boolean;
  stale: boolean;
  error?: string;
}

export interface Nox {
  /** For registerSource: its builds() gives the opened (kept) builds for an item, after reading the item's list. */
  source: BuildSource;
  /** An item's top builds on Nox's Frame. One request at most (none within the week), only when on. */
  listing(item: CatalogItem, ctx: SourceContext, opts?: { refresh?: boolean }): Promise<NoxListResult>;
  /** One build, for `item`: its page read now (spaced) unless it's kept. Throws with a message to show. */
  open(item: CatalogItem, path: string, ctx: SourceContext, opts?: { refresh?: boolean }): Promise<NoxOpened>;
}

const OFF = "Reading builds from Nox's Frame is off (Settings)";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Nox's Frame's page as read on 3 Sep 2026: it may have changed since. Open it in the list to read it again." */
export function keptCopyNote(fetchedAt: number): string {
  const d = new Date(fetchedAt);
  return `Nox's Frame's page as read on ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}: it may have changed since. Open it in the list to read it again.`;
}

/** Whether a listed build passes the age filter (settings.buildsMaxAgeDays, 0: no limit) by its card's date (no date: kept). */
export const noxListedWithinAge = (l: Pick<NoxListing, "date">, maxAgeDays: number, now: number): boolean => {
  if (!(maxAgeDays > 0) || !l.date) return true;
  const at = Date.parse(`${l.date}T00:00:00Z`);
  return !Number.isFinite(at) || now - at <= (maxAgeDays + 1) * DAY;
};

/**
 * The builds an item's list shows: the NOX_LISTED most voted among those within the age limit, then
 * the NOX_LISTED most voted older ones, which show only when the player asks for old ones. The age
 * filter comes first, so newer builds below five old top-voted ones are still offered.
 */
export function noxTopListed<T extends Pick<NoxListing, "date" | "votes">>(all: readonly T[], maxAgeDays: number, now: number): { shown: T[]; hiddenByAge: number } {
  const byVotes = (a: T, b: T) => (b.votes ?? 0) - (a.votes ?? 0);
  const fresh = all.filter((l) => noxListedWithinAge(l, maxAgeDays, now));
  const old = all.filter((l) => !noxListedWithinAge(l, maxAgeDays, now));
  return { shown: [...[...fresh].sort(byVotes).slice(0, NOX_LISTED), ...[...old].sort(byVotes).slice(0, NOX_LISTED)], hiddenByAge: old.length };
}

/** How long a list read is reused for the same item without asking the Rust side again (the page's read, then its list's). */
const LIST_REUSE_MS = 60_000;

/**
 * Nox's Frame for the Builds page. `enabled` reads `settings.buildsFromNox` at call time.
 *
 *   const nox = makeNox(noxFetcher, () => settings.buildsFromNox);
 *   registerSource(nox.source);
 */
export function makeNox(fetcher: NoxFetcher, enabled: () => boolean): Nox {
  /**
   * The last list answered, per item: the page's read and its list's read a moment later share it,
   * so a stale copy served because the site failed (which the Rust side tries the site again for)
   * costs one request, not two. A refresh always asks.
   */
  let last: { item: string; at: number; answer: NoxAnswer<NoxListing[]> } | null = null;
  async function list(item: string, refresh: boolean): Promise<NoxAnswer<NoxListing[]>> {
    if (!refresh && last?.item === item && Date.now() - last.at < LIST_REUSE_MS) return last.answer;
    const answer = await fetcher.list(item, refresh);
    last = { item, at: Date.now(), answer };
    return answer;
  }
  /** The list, and the pages already kept (read from the cache, never the network). */
  async function read(item: CatalogItem, ctx: SourceContext, refresh: boolean): Promise<[NoxListResult, Map<string, NoxAnswer<NoxPage>>]> {
    const kept = new Map<string, NoxAnswer<NoxPage>>();
    if (!gearKindOf(item)) return [{ entries: [], all: [], hiddenByAge: 0, fetchedAt: ctx.now, fromCache: true, stale: false }, kept];
    const answer = await list(item.uniqueName, refresh);
    const cards = (Array.isArray(answer.data) ? answer.data : []).map(cleanNoxListing).filter((l): l is NoxListing => !!l);
    const all: NoxListed[] = [];
    for (const l of [...cards].sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0))) {
      if (all.some((x) => x.path === l.path)) continue;
      const page = await fetcher.build(l.path, { cachedOnly: true });
      if (page) kept.set(l.path, { ...page, data: cleanNoxPage(page.data, l.path) });
      all.push({ ...l, opened: !!page });
    }
    const top = noxTopListed(all, ctx.maxAgeDays, ctx.now);
    return [{ entries: top.shown, all, hiddenByAge: top.hiddenByAge, fetchedAt: answer.fetchedAt, fromCache: answer.fromCache, stale: answer.stale, ...(answer.error ? { error: answer.error } : {}) }, kept];
  }

  async function listing(item: CatalogItem, ctx: SourceContext, opts: { refresh?: boolean } = {}): Promise<NoxListResult> {
    if (!enabled()) throw new Error(OFF);
    return (await read(item, ctx, opts.refresh === true))[0];
  }

  async function open(item: CatalogItem, path: string, ctx: SourceContext, opts: { refresh?: boolean } = {}): Promise<NoxOpened> {
    if (!enabled()) throw new Error(OFF);
    if (!isNoxSegment(path)) throw new Error("That isn't a Nox's Frame build");
    const answer = await fetcher.build(path, { refresh: opts.refresh === true });
    if (!answer) throw new Error("Nox's Frame didn't return the build");
    const page = cleanNoxPage(answer.data, path);
    const mapped = noxToBuild(page.build, item, ctx.catalog, { page, now: ctx.now });
    if (!mapped) throw new Error(`This build on Nox's Frame doesn't include ${item.name}`);
    return { ...mapped, fetchedAt: answer.fetchedAt, fromCache: answer.fromCache, stale: answer.stale, ...(answer.error ? { error: answer.error } : {}) };
  }

  const source: BuildSource = {
    id: NOX_HOST,
    label: NOX_SITE,
    network: true,
    permission: NOX_PERMISSION,
    async builds(item, ctx) {
      if (!enabled() || !gearKindOf(item)) return [];
      // Every build of the list already opened (kept), whatever its place: the page shows the ones the list does.
      const [got, kept] = await read(item, ctx, false);
      const out: Build[] = [];
      for (const l of got.all) {
        const answer = kept.get(l.path);
        const mapped = answer && noxToBuild(answer.data.build, item, ctx.catalog, { page: answer.data, now: ctx.now });
        if (!mapped || !withinAge(mapped.build, ctx.maxAgeDays, ctx.now)) continue;
        // A copy older than the week's cache (kept, never read again since): said with its age, first
        // in its note, as the page may have changed since.
        const b = mapped.build;
        out.push(answer.stale ? { ...b, note: b.note ? `${keptCopyNote(answer.fetchedAt)}\n${b.note}` : keptCopyNote(answer.fetchedAt) } : b);
      }
      return out;
    },
  };

  return { source, listing, open };
}

// ---------------------------------------------------------------- pasted codes

export interface NoxCodeResult extends NoxMapped {
  /** The other items the code holds, by name (or path when the catalog lacks it). */
  others: string[];
}

/** Whether some text looks like a Nox's Frame build code (to offer reading it as one). */
export const looksLikeNoxCode = (s: string): boolean => /^\s*NFB\d+:[A-Za-z0-9_-]{8,}={0,2}\s*$/.test(s);

/**
 * A build code pasted from Nox's Frame ("Copy build code"), read for `item`. `decode` unpacks it
 * (backend.ts's `noxFetcher.decode`, no network). Throws with a message to show.
 */
export async function parseNoxCode(code: string, item: CatalogItem, catalog: ReadonlyMap<string, CatalogItem>, decode: (code: string) => Promise<unknown>, now = Date.now()): Promise<NoxCodeResult> {
  if (!looksLikeNoxCode(code)) throw new Error("That isn't a Nox's Frame build code (they start with NFB1:)");
  const raw = await decode(code.trim());
  const items = noxItems(raw);
  const others = items.filter(([, p]) => p !== item.uniqueName).map(([, p]) => catalog.get(p)?.name ?? p);
  const mapped = noxToBuild(raw, item, catalog, { now });
  if (!mapped) throw new Error(items.length ? `This build code has no ${item.name}; it has ${others.join(", ")}` : "This build code holds no gear");
  return { ...mapped, others };
}
