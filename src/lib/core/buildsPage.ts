// What the Builds page works out, kept out of Svelte so it can be tested: which items take a build
// (and what to call them), the item search, how a chosen item's builds sort into the three tiers,
// a build's age and source in words, the links out to Overframe and Nox's Frame, the whisper to the
// cheapest seller, and MyOrbiter's suggestion's loadout and ideal riven as the card shows them.
//
// The builds core (./builds) does the real work: tiers, what you're missing, parsing, matching.

import type { CatalogItem } from "./types";
import { noxListedWithinAge, noxTopListed, against, buildDate, doublerShort, gearKindOf, sanitizeMaxAgeDays, slotLayout, usesReactor, type Against, type Build, type BuildMod, type BuildSourceRef, type GearKind, type MissingReport, type NoxListed, type ShardColour, type SlotLayout, type Tier, type TierResult, type Unmatched } from "./builds";
import { kitElementName, type Loadout, type LoadoutPick, type SlotKind } from "./builds/suggest";
import type { IdealStat } from "./builds/riven";
import { recipeItem, type RecipeFamily } from "./recipes";
import { familyOf } from "./modular";
import { tradeWhisper } from "./whisper";
import { needOf } from "./buildNeeds";
import { competitor, type BookOrder, type Me } from "./market";
import { errorText } from "./errorText";
import { buildsFor, saveBuild, withinAge } from "./builds/store";
import { basisOf, newBuildId } from "./builds/types";

export const TIERS: Tier[] = ["low", "medium", "high"];
/**
 * The tiers as player progression: what a new, an intermediate and a veteran
 * player can put in a build. The tab a build lands in is still the core's tier value (tierOf, from
 * capacity); its reasons show under each build as the capacity side of it.
 */
export const TIER_NAME: Record<Tier, string> = { low: "New player", medium: "Intermediate", high: "Veteran" };
/** The tab's tooltip: what the tier allows. */
export const TIER_TIP: Record<Tier, string> = {
  low: "New player: basic mods only. No Orokin Catalyst or Reactor, no Forma, no Archon shards, no arcanes.",
  medium: "Intermediate: an Orokin Catalyst or Reactor, an Exilus Adapter, regular Forma, augments, corrupted mods, Lua and spy-vault mods, and easy arcanes (Molt Augmented and the like). No Primed, Archon or Umbral mods, no Umbra Forma, no shards, no hard arcanes.",
  high: "Veteran: everything, Primed, Archon and Umbral mods, Umbra Forma and Tauforged Archon shards included.",
};

export const KIND_LABEL: Record<GearKind, string> = {
  warframe: "Warframe",
  primary: "Primary",
  secondary: "Secondary",
  melee: "Melee",
  companion: "Companion",
  companionWeapon: "Companion weapon",
  archwing: "Archwing",
  archgun: "Arch-gun",
  archmelee: "Arch-melee",
  necramech: "Necramech",
  exalted: "Exalted weapon",
  amp: "Amp",
  kdrive: "K-Drive",
};
const FAMILY_LABEL: Record<RecipeFamily, string> = { kitgun: "Kitgun chamber", zaw: "Zaw strike", amp: "Amp prism", moa: "MOA", hound: "Hound", predasite: "Predasite", vulpaphyla: "Vulpaphyla" };

/**
 * The kind of build an item takes, or null: warframes and their exalted weapons, every weapon,
 * companions and their weapons, archwings, arch-guns and arch-melee, Necramechs and amps. Modular
 * gear goes by the part its recipe is for (a kitgun's chamber, a zaw's strike, an amp's prism, a
 * MOA's or Hound's model, a Predasite's or Vulpaphyla's subspecies); its other parts take no build
 * of their own. K-Drives are left out.
 */
export function buildKindOf(item: Pick<CatalogItem, "uniqueName" | "category" | "type" | "productCategory">): GearKind | null {
  const u = item.uniqueName;
  if (/Blueprint$/.test(u)) return null;
  if (item.type === "Exalted Weapon") return "exalted";
  if (item.productCategory === "OperatorAmps") return "amp";
  const fam = familyOf(u);
  // Modular parts (filed under Pistols whatever they are, or as Kitgun/Zaw components and amps).
  const modular = !!fam || item.type === "Kitgun Component" || item.type === "Zaw Component" || item.type === "Amp" || (item.productCategory === "Pistols" && item.category !== "Secondary");
  if (modular) {
    const r = recipeItem(u);
    if (!r) return null;
    return r.family === "kitgun" ? "secondary" : r.family === "zaw" ? "melee" : r.family === "amp" ? "amp" : "companion";
  }
  const k = gearKindOf(item);
  return k === "kdrive" ? null : k;
}

const isChamber = (unique: string) => recipeItem(unique)?.family === "kitgun";

/**
 * The kinds of build an item's page offers: a kitgun chamber's Secondary, then Primary (a chamber
 * takes either grip); anything else its one kind (buildKindOf), none when it takes no build.
 * Elsewhere (Mastery, the rings) a chamber stays one item, as buildKindOf has it.
 */
export function kindChoices(item: Pick<CatalogItem, "uniqueName" | "category" | "type" | "productCategory">): GearKind[] {
  if (isChamber(item.uniqueName)) return ["secondary", "primary"];
  const k = buildKindOf(item);
  return k ? [k] : [];
}

/**
 * Whether Builds shows its landing: nothing picked, or a pick that takes no build (the item's page
 * needs a kind). The landing's lists are then the player's own, whatever was picked.
 */
export function onLanding(item: Pick<CatalogItem, "uniqueName" | "category" | "type" | "productCategory"> | null | undefined): boolean {
  return !item || kindChoices(item).length === 0;
}

/**
 * The kind a build is counted as on its item: a kitgun chamber's follows the grip it names in its
 * parts, else the kind it was kept with (Primary or Secondary; one saved before there was a choice
 * reads as Secondary). Other gear: its one kind.
 */
export function buildKindFor(b: Pick<Build, "kind" | "parts">, item: Pick<CatalogItem, "uniqueName" | "category" | "type" | "productCategory">): GearKind | null {
  if (!isChamber(item.uniqueName)) return buildKindOf(item);
  for (const p of b.parts ?? []) {
    if (/ModularPrimaryHandle/.test(p)) return "primary";
    if (/ModularSecondaryHandle/.test(p)) return "secondary";
  }
  return b.kind === "primary" ? "primary" : "secondary";
}

/**
 * Saved builds for an item MyOrbiter doesn't know (gone from the catalog after a game update) or
 * that takes no build any more (the Helminth): kept, and listed so they can be read and deleted.
 */
export function unknownItemBuilds(builds: readonly Build[], catalog: ReadonlyMap<string, CatalogItem>): Build[] {
  return builds.filter((b) => {
    if (isOverframe(b)) return false;
    const c = catalog.get(b.item);
    return !c || !buildKindOf(c);
  });
}

/** One item's saved builds on the landing's Your builds: the item, the kind each is built as, newest first. */
export interface YourItemBuilds {
  item: CatalogItem;
  builds: { build: Build; kind: GearKind }[];
  /** When its newest build was saved or changed (ms). */
  last: number;
}

/**
 * Every saved build (but Overframe's links, and those for an item MyOrbiter doesn't know, which
 * unknownItemBuilds lists), grouped by item: the item changed most recently first, and in each
 * item the newest build first.
 */
export function yourBuilds(builds: readonly Build[], catalog: ReadonlyMap<string, CatalogItem>): YourItemBuilds[] {
  const by = new Map<string, YourItemBuilds>();
  for (const b of builds) {
    if (isOverframe(b)) continue;
    const item = catalog.get(b.item);
    const kind = item ? buildKindFor(b, item) : null;
    if (!item || !kind) continue;
    const g = by.get(b.item) ?? { item, builds: [], last: 0 };
    g.builds.push({ build: b, kind });
    g.last = Math.max(g.last, buildDate(b));
    by.set(b.item, g);
  }
  const groups = [...by.values()];
  for (const g of groups) g.builds.sort((a, b) => buildDate(b.build) - buildDate(a.build));
  return groups.sort((a, b) => b.last - a.last || a.item.name.localeCompare(b.item.name));
}

/**
 * A build's line on the landing: how many of the things it takes MyOrbiter could check you have
 * (`have` of `of`), how many are left (`todo`: to get, to build or claim, or only to rank up), how
 * many it couldn't check (not counted as done), and what ranking its mods takes.
 */
export function buildCount(r: Pick<MissingReport, "lines" | "todo" | "unchecked" | "endo" | "credits" | "costUnknown">): { have: number; of: number; todo: number; get: number; build: number; rank: number; unchecked: number; endo: number; credits: number; partial: boolean } {
  const of = r.lines.length - r.unchecked;
  const n = { get: 0, build: 0, rank: 0 };
  for (const l of r.lines) {
    const k = needOf(l);
    if (k) n[k]++;
  }
  return { have: of - r.todo, of, todo: r.todo, ...n, unchecked: r.unchecked, endo: r.endo, credits: r.credits, partial: r.costUnknown.length > 0 };
}

/** The "Hide older than" box's value as days: a number (a number input's binding gives one), text, or empty (0: never hidden). */
export function ageFromInput(v: unknown): number {
  if (v == null || (typeof v === "string" && v.trim() === "")) return 0;
  return sanitizeMaxAgeDays(typeof v === "string" ? Number(v) : v);
}

/** A build you have everything for: nothing missing, and every line could be checked. */
export const readyBuild = (r: Pick<MissingReport, "todo" | "unchecked">): boolean => r.todo === 0 && r.unchecked === 0;

/** What the landing and the build's card say of its count ("1 to get, 2 to rank up"): "Complete" only when every line was checked and none is left. */
export function buildStatus(n: { of: number; todo: number; get: number; build: number; rank: number; unchecked: number }): string {
  const unchecked = n.unchecked ? `${n.unchecked} couldn't be checked` : "";
  if (n.todo) return [n.get && `${n.get} to get`, n.build && `${n.build} to build or claim`, n.rank && `${n.rank} to rank up`, unchecked].filter(Boolean).join(", ");
  if (n.unchecked) return n.of ? `None missing, ${unchecked}` : unchecked;
  return n.of ? "Complete" : "Nothing to check";
}

/** What a build's tab says of the same count: what is left, else "ready"; what couldn't be checked only when nothing else is left (never "ready" then). */
export function tabStatus(n: Parameters<typeof buildStatus>[0]): string {
  if (n.todo) return buildStatus({ ...n, unchecked: 0 });
  if (n.unchecked) return buildStatus({ ...n, of: 0 });
  return n.of ? "ready" : "nothing to check";
}

/** The Endo and credits the last inventory read gave (settings.game); null: not read. */
export interface Wallet {
  endo: number | null;
  credits: number | null;
}

/** Ranking a build's mods against what is held: each figure, and what the card adds under them. */
export interface RankCost {
  endo: Against;
  credits: Against;
  /** Partial: some mod's rarity isn't one the rule covers, so it isn't counted. */
  partial: boolean;
  /** What isn't known: Endo or credits no read has given, mods whose rarity gives no figure; "" when all is. */
  note: string;
}

const fig = (n: number) => n.toLocaleString("en");

/**
 * What ranking every mod a build wants takes, in Endo and credits, against what the last
 * inventory read holds, and how much is short. Null when there is nothing to rank.
 */
export function rankCost(r: Pick<MissingReport, "endo" | "credits" | "costUnknown">, w: Wallet): RankCost | null {
  const partial = r.costUnknown.length > 0;
  if (!r.endo && !r.credits && !partial) return null;
  const endo = against(r.endo, w.endo);
  const credits = against(r.credits, w.credits);
  const unread = endo.held == null || credits.held == null ? `No inventory read has given your ${endo.held == null && credits.held == null ? "Endo and credits" : endo.held == null ? "Endo" : "credits"} yet, so MyOrbiter can't say what is short.` : "";
  const left = partial ? `Partial: ${r.costUnknown.join(", ")} not counted, ${r.costUnknown.length === 1 ? "its" : "their"} rarity not one the rule covers.` : "";
  return { endo, credits, partial, note: [unread, left].filter(Boolean).join(" ") };
}

/** A cost's few words against what is held: how much is short, else what is held. */
export const heldWord = (a: Against): string => (a.held == null ? "held not known" : a.short ? `${fig(a.short)} short` : `${fig(a.held)} held`);

/**
 * Something worked out once per build and per `key` (the catalog a tier was counted against, the
 * model a report was read from): a new key works it out again, so a data update or a new
 * collection is never answered from before it, and per `kind` it was counted as (a kitgun
 * chamber's build is shown as a Secondary or a Primary). Builds are replaced, never changed, when
 * edited.
 */
export class PerBuild<T> {
  #by = new WeakMap<object, WeakMap<Build, Map<string, T>>>();
  get(b: Build, key: object, make: () => T, kind = ""): T {
    let m = this.#by.get(key);
    if (!m) this.#by.set(key, (m = new WeakMap()));
    let k = m.get(b);
    if (!k) m.set(b, (k = new Map()));
    if (k.has(kind)) return k.get(kind)!;
    const v = make();
    k.set(kind, v);
    return v;
  }
}

/** A tier in words: "Can't tell" when a mod MyOrbiter doesn't know is all that puts it at Veteran. */
export const tierWord = (t: Pick<TierResult, "tier" | "unsure">): string => (t.unsure ? "Can't tell" : TIER_NAME[t.tier]);
/** The tooltip for "Can't tell". */
export const UNSURE_TIP = "Can't tell: the build holds a mod or arcane MyOrbiter doesn't know (renamed or removed by a game update), so it can't say which tier it needs. It is counted as Veteran.";

// What MyOrbiter's suggestion invests, as its card counts it: the note says this, never figures of its own.
const INVEST = /(?:New player: basic mods only, no Orokin (?:Reactor|Catalyst), no Forma: \d+ capacity\.|(?:New player|Intermediate|Veteran)(?: \([^)]*\))?: with an? [^:]*: \d+ capacity\.)/;
const RUNS_OUT = /: \d+ capacity runs out first\./g;

/** The investment sentence of MyOrbiter's suggestion, from its card's count. */
export function investLine(kind: GearKind, t: Pick<TierResult, "tier" | "catalyst" | "forma" | "umbraForma" | "exilusAdapter" | "arcaneAdapter" | "capacity">): string {
  const doubler = usesReactor(kind) ? "Orokin Reactor" : "Orokin Catalyst";
  if (t.tier === "low") return `New player: basic mods only, no ${doubler}, no Forma: ${t.capacity} capacity.`;
  const takes = [t.catalyst ? `an ${doubler}` : "", t.forma ? `${t.forma} Forma${t.umbraForma ? ` (${t.umbraForma} Umbra)` : ""}` : "", t.exilusAdapter ? "an Exilus Adapter" : "", t.arcaneAdapter ? "an Arcane Adapter" : ""].filter(Boolean);
  const list = takes.length > 1 ? `${takes.slice(0, -1).join(", ")} and ${takes[takes.length - 1]}` : (takes[0] ?? "");
  return `${TIER_NAME[t.tier]}${t.tier === "medium" ? " (no Primed, Archon or Umbral mods, no shards)" : ""}: ${list ? `with ${list}: ` : ""}${t.capacity} capacity.`;
}

/**
 * The note a card shows. MyOrbiter's suggestion (or a saved copy of it, however old) says what it
 * invests in the card's own figures: its investment sentence is made from the card's count, and an
 * older note's figures are replaced by it. Any other build's note is shown as written.
 */
export function noteShown(b: Pick<Build, "source" | "note" | "kind">, t: TierResult): string {
  const note = b.note ?? "";
  if (b.source !== "orbiter") return note;
  const invest = investLine(b.kind, t);
  const plain = note.replace(RUNS_OUT, ": the capacity runs out first.");
  return INVEST.test(plain) ? plain.replace(INVEST, invest) : `${invest} ${plain}`.trim();
}

/** What to call an item's kind under its name: its gear kind, or what modular part it is. */
export function kindLabelOf(item: Pick<CatalogItem, "uniqueName" | "type">, kind: GearKind): string {
  const r = recipeItem(item.uniqueName);
  if (r) return FAMILY_LABEL[r.family];
  if (kind === "primary" || kind === "secondary" || kind === "melee") return item.type && item.type !== "Melee" && item.type !== kind ? `${KIND_LABEL[kind]} · ${item.type}` : KIND_LABEL[kind];
  return KIND_LABEL[kind];
}

export interface BuildableItem {
  unique: string;
  name: string;
  kind: GearKind;
  label: string;
  owned: boolean;
  /** Has a recipe (modular gear). */
  modular: boolean;
}

/**
 * Every item that takes a build, yours first, then by name. `owned`: copies you hold (the model's
 * owned()). One entry per name: where the catalog has two items of the same name, the one you hold
 * or else the first.
 */
export function buildableItems(catalog: Iterable<CatalogItem>, owned: (unique: string) => number): BuildableItem[] {
  const byName = new Map<string, BuildableItem>();
  for (const c of catalog) {
    if (!c.name || c.category === "Mods" || c.category === "Arcanes") continue;
    const kind = buildKindOf(c);
    if (!kind) continue;
    const x: BuildableItem = { unique: c.uniqueName, name: c.name, kind, label: kindLabelOf(c, kind), owned: owned(c.uniqueName) > 0, modular: !!recipeItem(c.uniqueName) };
    const had = byName.get(c.name);
    if (!had || (x.owned && !had.owned)) byName.set(c.name, x);
  }
  return [...byName.values()].sort((a, b) => Number(b.owned) - Number(a.owned) || a.name.localeCompare(b.name));
}

const fold = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[’'`]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Items whose name matches what's typed: names starting with it first, then a word starting with
 * it, then containing it; yours before the rest at each step, then by name.
 */
export function searchItems(items: readonly BuildableItem[], q: string, limit = 30): BuildableItem[] {
  const k = fold(q);
  if (!k) return items.slice(0, limit);
  const scored: { x: BuildableItem; s: number }[] = [];
  for (const x of items) {
    const n = fold(x.name);
    const s = n.startsWith(k) ? 0 : ` ${n}`.includes(` ${k}`) ? 1 : n.includes(k) || n.replace(/ /g, "").includes(k.replace(/ /g, "")) ? 2 : -1;
    if (s >= 0) scored.push({ x, s });
  }
  return scored
    .sort((a, b) => a.s - b.s || Number(b.x.owned) - Number(a.x.owned) || a.x.name.length - b.x.name.length || a.x.name.localeCompare(b.x.name))
    .slice(0, limit)
    .map((v) => v.x);
}

/**
 * Where to start when nothing is open yet: your own gear, the most built first (`invest`: Forma
 * and a Catalyst or Reactor on your best copy), at most two of a kind, frames and the three weapon
 * slots before companions. Without gear data every score is 0 and it goes by name.
 */
export function startingItems(items: readonly BuildableItem[], invest: (unique: string) => number, limit = 6): BuildableItem[] {
  const order: GearKind[] = ["warframe", "primary", "secondary", "melee", "companion"];
  const mine = items
    .filter((x) => x.owned && !x.modular && order.includes(x.kind))
    .map((x) => ({ x, n: invest(x.unique) }))
    .sort((a, b) => b.n - a.n || order.indexOf(a.x.kind) - order.indexOf(b.x.kind) || a.x.name.localeCompare(b.x.name));
  const out: BuildableItem[] = [];
  const per = new Map<GearKind, number>();
  for (const { x } of mine) {
    if ((per.get(x.kind) ?? 0) >= 2) continue;
    per.set(x.kind, (per.get(x.kind) ?? 0) + 1);
    out.push(x);
    if (out.length >= limit) break;
  }
  return out;
}

/** Recent items: the ones opened this session (newest first), then the ones with saved builds, newest first. */
export function recentItems(opened: readonly string[], builds: readonly Build[], limit = 8): string[] {
  const out: string[] = [];
  const add = (u: string) => !out.includes(u) && out.push(u);
  opened.forEach(add);
  [...builds].sort((a, b) => buildDate(b) - buildDate(a)).forEach((b) => add(b.item));
  return out.slice(0, limit);
}

// ---------------------------------------------------------------- arranging the builds

/** Where a shown build stands: starred, saved by you (pasted or your own), from a site, MyOrbiter's. */
export type Place = "favourite" | "saved" | "site" | "orbiter";

export interface Shown {
  build: Build;
  tier: TierResult;
  place: Place;
  /** In settings.builds (so it can be deleted or edited in place). */
  saved: boolean;
  /** MyOrbiter's live suggestion: the copy of it the player saved (or starred), shown beside it. */
  copy?: Build;
}

const sameMod = (a: { path: string; rank?: number | null } | null | undefined, b: { path: string; rank?: number | null } | null | undefined) => (a?.path ?? null) === (b?.path ?? null) && (a?.rank ?? null) === (b?.rank ?? null);
/**
 * Whether a saved build is a copy of MyOrbiter's live suggestion as it is now: a saved suggestion
 * for the same item and tier with the same mods and arcanes. A copy saved under the suggestion's id
 * (as saving did before) counts only while its mods still match: the live one may have moved on.
 */
export function copyOfSuggestion(saved: Build, live: Build): boolean {
  if (saved.source !== "orbiter" || saved.item !== live.item || saved.kind !== live.kind) return false;
  if ((saved.madeFor ?? null) !== (live.madeFor ?? null)) return false;
  const mods = (b: Build) => b.mods.filter(Boolean);
  return sameMod(saved.aura, live.aura) && sameMod(saved.aura2, live.aura2) && sameMod(saved.exilus, live.exilus) && sameMod(saved.stance, live.stance)
    && mods(saved).length === mods(live).length && mods(saved).every((m, i) => sameMod(m, mods(live)[i]))
    && saved.arcanes.length === live.arcanes.length && saved.arcanes.every((a, i) => sameMod(a, live.arcanes[i]));
}

const isSite = (s: BuildSourceRef): s is { url: string; site: string } => typeof s === "object" && s !== null;

/**
 * One item's builds sorted into the three tiers by what each needs (tierOf), each tier in this
 * order: favourites first, then the ones you pasted or made, then a site's (most votes first), then
 * MyOrbiter's suggestion, labelled. `saved`: the item's saved builds, whatever their age.
 * `site`: builds a network source gave (any already saved are skipped). `suggestions`: MyOrbiter's,
 * by the tier it was made for (it stays in that tab; a saved copy goes by its own tier). A saved or
 * starred copy never hides the live suggestion: the live one shows too, with the copy noted
 * (`copy`), since it changes with the collection and the copy doesn't.
 */
export function arrange(saved: readonly Build[], site: readonly Build[], suggestions: Partial<Record<Tier, Build>>, tierFor: (b: Build) => TierResult): Record<Tier, Shown[]> {
  const out: Record<Tier, Shown[]> = { low: [], medium: [], high: [] };
  const ids = new Set(saved.map((b) => b.id));
  const rank: Record<Place, number> = { favourite: 0, saved: 1, site: 2, orbiter: 3 };
  for (const b of saved) {
    const t = tierFor(b);
    const place: Place = b.favourite ? "favourite" : b.source === "orbiter" ? "orbiter" : isSite(b.source) ? "site" : "saved";
    out[t.tier].push({ build: b, tier: t, place, saved: true });
  }
  for (const b of site) {
    if (ids.has(b.id)) continue;
    ids.add(b.id);
    const t = tierFor(b);
    out[t.tier].push({ build: b, tier: t, place: b.source === "orbiter" ? "orbiter" : "site", saved: false });
  }
  for (const tier of TIERS) {
    const b = suggestions[tier];
    if (!b) continue;
    const copy = saved.find((x) => copyOfSuggestion(x, b));
    out[tier].push({ build: b, tier: tierFor(b), place: "orbiter", saved: false, ...(copy ? { copy } : {}) });
  }
  for (const tier of TIERS) {
    // Stable within a place: saved ones keep buildsFor's order (newest first); a site's by votes.
    const at = new Map(out[tier].map((s, i) => [s, i]));
    out[tier].sort((a, b) => rank[a.place] - rank[b.place] || (a.place === "site" && b.place === "site" ? (b.build.votes ?? 0) - (a.build.votes ?? 0) : 0) || at.get(a)! - at.get(b)!);
  }
  return out;
}

// ---------------------------------------------------------------- the builds as tabs

/** The last tab: the builds other sites list for the item, and how old they may be. */
export const SITES_TAB = "From other sites";

/** What the other sites' tab says: a read under way, builds hidden for their age (said also when a read failed), a read that failed, else the sites. */
export function sitesWord(s: { reading: boolean; failed: string | null; hidden: number; nox: boolean }): string {
  if (s.reading) return "reading…";
  const words = [s.hidden ? `${s.hidden} older hidden` : "", s.failed ? `${s.failed} didn't answer` : ""].filter(Boolean);
  if (words.length) return words.join(", ");
  return s.nox ? "Overframe, Nox's Frame" : "Overframe";
}

/** What a build is called: its own title, else where it is from. A saved suggestion's leaves out whose it is, said beside it. */
export function buildTitle(b: Pick<Build, "source" | "title">): string {
  if (b.source === "orbiter") return b.title?.replace(/^(?:MyO|o)rbiter's suggestion \((.*)\)$/, "$1") ?? "MyOrbiter's suggestion";
  return b.title ?? (b.source === "mine" ? "Your build" : isSite(b.source) ? `${b.source.site} build` : "Pasted build");
}

/** One build of the item as a tab. */
export interface BuildTab {
  /** The build's id; a live suggestion's tier ("live:high"), as its id changes with its variant and can be a saved copy's too. */
  key: string;
  shown: Shown;
  /** The build's title; a live suggestion's tier. */
  name: string;
  /** "yours" for a saved one, "suggested", or the site it is from. */
  by: string;
}

/**
 * An item's builds as tabs: the player's own first, in `saved`'s order (favourites, then the
 * newest), then MyOrbiter's suggestion for each tier, then the ones from a site, most votes first.
 */
export function buildTabs(by: Record<Tier, readonly Shown[]>, saved: readonly Build[]): BuildTab[] {
  const at = new Map(saved.map((b, i) => [b.id, i]));
  const all = TIERS.flatMap((tier) => by[tier].map((shown) => ({ tier, shown })));
  const tab = (shown: Shown, from: string): BuildTab => ({ key: shown.build.id, shown, name: buildTitle(shown.build), by: from });
  const live = (s: Shown) => !s.saved && s.build.source === "orbiter";
  return [
    ...all.filter((x) => x.shown.saved).sort((a, b) => (at.get(a.shown.build.id) ?? 0) - (at.get(b.shown.build.id) ?? 0)).map((x) => tab(x.shown, "yours")),
    ...all.filter((x) => live(x.shown)).map((x) => ({ key: `live:${x.tier}`, shown: x.shown, name: TIER_NAME[x.tier], by: "suggested" })),
    ...all.filter((x) => !x.shown.saved && !live(x.shown)).sort((a, b) => (b.shown.build.votes ?? 0) - (a.shown.build.votes ?? 0)).map((x) => tab(x.shown, sourceName(x.shown.build.source))),
  ];
}

/** The tab open: the one picked while it is there, else the first build's, else the other sites'. */
export function openTab(tabs: readonly BuildTab[], picked: string | null): string {
  if (picked === SITES_TAB || tabs.some((t) => t.key === picked)) return picked!;
  return tabs[0]?.key ?? SITES_TAB;
}

/** How many saved builds, and how many of a site's, show as tabs before the rest go behind "more". */
const TABS_SHOWN = 3;

/** The tabs in view: of a long list of saved builds, or of a site's, the first few and the open one; `more`: how many are left out. */
export function fewTabs(tabs: readonly BuildTab[], open: string, all: boolean): { tabs: BuildTab[]; more: number } {
  const group = (t: BuildTab) => (t.shown.saved ? "yours" : t.key.startsWith("live:") ? "live" : "site");
  const of = (g: string) => tabs.filter((t) => group(t) === g);
  const kept = tabs.filter((t) => {
    const g = of(group(t));
    return all || group(t) === "live" || g.length <= TABS_SHOWN + 1 || g.indexOf(t) < TABS_SHOWN || t.key === open;
  });
  return { tabs: kept, more: tabs.length - kept.length };
}

/**
 * The tier a copy of the item stands at by what the game says is on it, as the tiers count it:
 * Archon Shards or an Umbra polarity (Umbra Forma) are Veteran; an Orokin Catalyst or Reactor, the
 * Exilus slot or any Forma, Intermediate; else New player. Null: no copy read.
 */
export function copyTier(c: { f: number; p?: number | null; shards?: readonly unknown[]; pol?: readonly (readonly [number, string])[] } | null | undefined): Tier | null {
  if (!c) return null;
  if (c.shards?.length || c.pol?.some(([, code]) => code === "AP_UMBRA")) return "high";
  if (c.f & 1 || c.f & 2 || (c.p ?? 0) > 0) return "medium";
  return "low";
}

/** What the item's top line can't say of your copy, in words: "Catalyst, Forma and Exilus not known". Null: all of it is known. */
export function notKnownOn(on: { catalyst: boolean | null; exilus: boolean | null; forma: number | null }, doubler: string, exilus: boolean): string | null {
  const xs = [on.catalyst == null ? doubler : "", on.forma == null ? "Forma" : "", exilus && on.exilus == null ? "Exilus" : ""].filter(Boolean);
  return xs.length ? `${xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : xs[0]} not known` : null;
}

/**
 * The saved build an item's page opens on, and the kind it is built as (a kitgun chamber has two): a
 * favourite first, else the newest, whatever its age, of those the page shows (no Overframe link).
 * Null: none saved.
 */
export function opensOn(builds: readonly Build[], item: Pick<CatalogItem, "uniqueName" | "category" | "type" | "productCategory">): { build: Build; kind: GearKind } | null {
  const build = buildsFor(builds, item.uniqueName).find((b) => !isOverframe(b));
  const kind = build ? buildKindFor(build, item) : null;
  return build && kind ? { build, kind } : null;
}

/**
 * How many of an item's builds the age filter hides (Nox's Frame's list counts its own): a site's
 * that aren't saved. A saved one, pasted or from a site, is the player's own and always shows.
 */
export function hiddenByAge(saved: readonly Build[], site: readonly Build[], maxAgeDays: number, now: number): number {
  const ids = new Set(saved.map((b) => b.id));
  return site.filter((b) => !ids.has(b.id) && !withinAge(b, maxAgeDays, now)).length;
}

/**
 * A saved build from a site, edited in place and changed, is the player's own: a new id (so it no
 * longer stands in for the site's build in the list), source "mine", and the site's page, name and
 * author kept as what it was based on. The site's votes and date go: they were the site's build's.
 * Unchanged, or a build of any other source, it is kept as it is.
 */
export function editedInPlace(b: Build, changed: boolean, now = Date.now()): Build {
  if (!changed || !isSite(b.source)) return b;
  const basedOn = basisFrom(b);
  const out: Build = { ...b, id: newBuildId(now), source: "mine", ...(basedOn ? { basedOn } : {}) };
  if (basedOn) delete out.author;
  delete out.votes;
  delete out.updatedAt;
  return out;
}

/**
 * What a build made from `b` is based on: a site's build, its page, site and author; a build that
 * was based on one already, that one. Through the saved rule (basisOf), so what is kept now is what
 * loads after a restart.
 */
export function basisFrom(b: Build): Build["basedOn"] | null {
  if (isSite(b.source)) return basisOf({ url: b.source.url, site: b.source.site, author: b.author });
  return b.basedOn ? basisOf(b.basedOn) : null;
}

/** Saves an edited build where the one it was made from stood (`was`: that one's id, when it changed). */
export function replaceBuild(builds: readonly Build[], was: string, b: Build): Build[] {
  const i = builds.findIndex((x) => x.id === was);
  if (i < 0 || was === b.id) return saveBuild(builds, b);
  return builds.filter((x, j) => j === i || x.id !== b.id).map((x) => (x.id === was ? b : x));
}

/** "based on <author> (<site>)" for a build edited from a site's, or null. */
export function basedOnLine(b: Build): string | null {
  if (!b.basedOn) return null;
  return b.basedOn.author ? `based on ${b.basedOn.author}'s build on ${b.basedOn.site}` : `based on a build on ${b.basedOn.site}`;
}

/** One of the editor's slots: its key, the kind of mod it takes, its label and what the build has in it. */
export interface EditorSlot {
  key: string;
  role: "aura" | "stance" | "exilus" | "mod" | "arcane";
  label: string;
  mod: BuildMod | null;
}

/**
 * The editor's slots for a build, in the order it shows them. A second aura the build holds is shown
 * even where the item has one aura slot, so saving never drops it unseen.
 */
export function editorSlots(b: Build, layout: SlotLayout): EditorSlot[] {
  const slot = (key: string, role: EditorSlot["role"], label: string, mod: BuildMod | null | undefined): EditorSlot => ({ key, role, label, mod: mod ?? null });
  return [
    ...(layout.aura ? [slot("aura", "aura", "Aura", b.aura)] : []),
    ...(layout.aura2 || b.aura2 ? [slot("aura2", "aura", "Second aura", b.aura2)] : []),
    ...(layout.stance ? [slot("stance", "stance", "Stance", b.stance)] : []),
    ...(layout.exilus ? [slot("exilus", "exilus", "Exilus", b.exilus)] : []),
    ...Array.from({ length: layout.mods }, (_, i) => slot(`m${i}`, "mod", `Slot ${i + 1}`, b.mods[i])),
    ...Array.from({ length: layout.arcanes }, (_, i) => slot(`a${i}`, "arcane", `Arcane ${i + 1}`, b.arcanes[i])),
  ];
}

/** What the editor's slots hold, as the build keeps it. `aura2` only where the editor shows that slot. */
export function editorBuild(slots: readonly { key: string; mod: BuildMod | null }[], layout: SlotLayout): Pick<Build, "aura" | "aura2" | "stance" | "exilus" | "mods" | "arcanes"> {
  const at = (key: string) => slots.find((s) => s.key === key)?.mod ?? null;
  return {
    aura: at("aura"),
    ...(slots.some((s) => s.key === "aura2") ? { aura2: at("aura2") } : {}),
    stance: at("stance"),
    exilus: at("exilus"),
    mods: Array.from({ length: layout.mods }, (_, i) => at(`m${i}`)),
    arcanes: Array.from({ length: layout.arcanes }, (_, i) => at(`a${i}`)).filter((m): m is BuildMod => !!m),
  };
}

/** The editor's slot that already holds a name, other than `key`'s own: its label, or null. A mod or arcane goes in one slot only. */
export function heldElsewhere(slots: readonly { key: string; label: string; path: string | null }[], key: string, path: string): string | null {
  return slots.find((s) => s.key !== key && s.path === path)?.label ?? null;
}

/** The editor's Helminth line: both parts, or neither; an ability without the one it replaces says so. */
export function helminthFrom(ability: string, replaces: string): { helminth: { ability: string; replaces: string } | null; problem: string | null } {
  const a = ability.trim();
  const r = replaces.trim();
  if (a && r) return { helminth: { ability: a, replaces: r }, problem: null };
  if (a) return { helminth: null, problem: "Say which ability it replaces, or clear the Helminth ability" };
  return { helminth: null, problem: null };
}

/** What is wrong with a name in one of the editor's slots, as a sentence's end ("“Blorp” wasn't found"). */
export function wrongName(p: Pick<Unmatched, "text" | "reason" | "why">, item: string): string {
  const what = `“${p.text}”`;
  if (p.reason === "unknown") return `${what} wasn't found`;
  if (p.reason === "no-flawed") return `${what} has no Flawed version`;
  if (p.reason === "wrong-gear") return `${what} isn't for ${item}${p.why ? ` (${p.why})` : ""}`;
  return `${what} is ${p.why ?? "not for this slot"}`;
}

/** The slots still to fix, by name: "Slot 3", "Slot 3 and Exilus", "Slot 3, Exilus and 2 more". */
export function toFix(labels: readonly string[]): string {
  if (labels.length < 3) return labels.join(" and ");
  return `${labels[0]}, ${labels[1]} and ${labels.length - 2} more`;
}

/** What the editor's row beside Save says a build takes: "with a Reactor", "2 Forma (1 Umbra)" or "No Forma". */
export function takesWords(kind: GearKind, t: Pick<TierResult, "catalyst" | "forma" | "umbraForma">): string[] {
  return [
    ...(t.catalyst ? [`with a ${doublerShort(kind)}`] : []),
    t.forma ? `${t.forma} Forma${t.umbraForma ? ` (${t.umbraForma} Umbra)` : ""}` : "No Forma",
  ];
}

/** What the card's fold over the capacity, the Forma and the tier's reasons says: "Capacity 59/60, 6 Forma, and why". */
export function capacityWords(t: Pick<TierResult, "drain" | "capacity" | "forma" | "umbraForma">): string {
  return `Capacity ${t.drain}/${t.capacity}, ${t.forma ? `${t.forma} Forma${t.umbraForma ? ` (${t.umbraForma} Umbra)` : ""}` : "no Forma"}, and why`;
}

/** What the card's fold over what goes with a build says, by what is in it; "" with nothing. */
export function extrasWords(has: { riven: boolean; withIt: boolean; upgrades: boolean }): string {
  const s = [has.riven && "ideal riven", has.withIt && "what goes with it", has.upgrades && "better mods to get"].filter((x) => x !== false).join(", ");
  return s && s[0].toUpperCase() + s.slice(1);
}

/** Names typed in the editor that the build leaves out, by slot, for the preview to mark (ModGrid.svelte). */
export interface LeftOut {
  /** By the grid's slot: a mod slot's number, "aura", "aura2", "stance" or "exilus". */
  slots: Record<string, string>;
  arcanes: string[];
  helminth: string | null;
}

/** Each slot whose text isn't placed in the build. `m0` is the grid's slot 1. */
export function leftOut(slots: readonly { key: string; role: EditorSlot["role"]; text: string; path: string | null }[], helminth: string | null): LeftOut {
  const out: LeftOut = { slots: {}, arcanes: [], helminth };
  for (const s of slots) {
    const text = s.text.trim();
    if (!text || s.path) continue;
    if (s.role === "arcane") out.arcanes.push(text);
    else out.slots[s.role === "mod" ? String(Number(s.key.slice(1)) + 1) : s.key] = text;
  }
  return out;
}

// ---------------------------------------------------------------- words

/** How long ago, in words: "today", "yesterday", "5 days ago", "3 weeks ago", "4 months ago", "2 years ago". */
export function ago(at: number, now = Date.now()): string {
  const days = Math.floor((now - at) / 86_400_000);
  if (days < 1) return "today";
  if (days < 2) return "yesterday";
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  if (days < 365) {
    const months = Math.max(2, Math.floor(days / 30.44));
    return `${months} months ago`;
  }
  const y = Math.floor(days / 365.25);
  return y <= 1 ? "a year ago" : `${y} years ago`;
}

/** A build's age in words: when its source last changed it, else when you added it. */
export function ageLine(b: Build, now = Date.now()): string {
  return b.updatedAt != null ? `updated ${ago(b.updatedAt, now)}` : `added ${ago(b.importedAt, now)}`;
}

/** Where a build came from, in a word or two. */
export function sourceName(s: BuildSourceRef): string {
  if (s === "pasted") return "Pasted";
  if (s === "mine") return "Yours";
  if (s === "orbiter") return "MyOrbiter's suggestion";
  return s.site;
}

// ---------------------------------------------------------------- links out

/** URL path words: "Soma Prime" → "soma-prime", "Kuva Nukor" → "kuva-nukor". */
export const slugOf = (name: string) => fold(name.replace(/&/g, " and ")).replace(/ /g, "-");

const NOX_SECTION: Partial<Record<GearKind, string>> = {
  warframe: "warframes",
  primary: "primary-weapons",
  secondary: "secondary-weapons",
  melee: "melee-weapons",
  companion: "companions",
  archwing: "archwings",
  archgun: "arch-guns",
  archmelee: "arch-melee",
  necramech: "necramechs",
};

/**
 * The item's page on Nox's Frame (noxsframe.com/<section>/<name>, as its sitemap has them), which
 * lists its builds; its builds index for what it has no page for (modular parts, companion weapons,
 * exalted weapons). Opened in your browser: MyOrbiter never fetches it.
 */
export function noxUrl(name: string, kind: GearKind, modular = false): string {
  const section = modular ? null : NOX_SECTION[kind];
  return section ? `https://noxsframe.com/${section}/${slugOf(name)}` : "https://noxsframe.com/builds";
}

/**
 * Overframe, for the item: its search, on overframe.gg, opened in your browser. MyOrbiter never
 * fetches Overframe. Its terms (and its reply by email, 3 Nov) allow linking to it; they don't
 * allow showing its builds' contents in MyOrbiter. Unverified: the search path (/search/?q=).
 */
export function overframeUrl(name: string): string {
  return `https://overframe.gg/search/?q=${encodeURIComponent(name)}`;
}

/** Whether a URL is on Overframe (overframe.gg or a subdomain). */
export function onOverframe(url: string): boolean {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return h === "overframe.gg" || h.endsWith(".overframe.gg");
  } catch {
    return false;
  }
}

/**
 * A build from Overframe: shown only as a link to it (title, author, Open on Overframe), never with
 * its mods, arcanes or shards, and never checked against your inventory. Overframe allows linking
 * to its builds, not showing them.
 */
export const isOverframe = (b: Pick<Build, "source">): boolean => typeof b.source === "object" && b.source !== null && onOverframe(b.source.url);

/** An Overframe build as MyOrbiter may keep it: the link, title, author and dates, none of its contents. */
export function linkOnly(b: Build): Build {
  const { aura: _a, aura2: _a2, exilus: _e, stance: _s, polarities: _p, helminth: _h, parts: _pa, forma: _f, catalyst: _c, adapters: _ad, note: _n, ...rest } = b;
  return { ...rest, mods: [], arcanes: [], shards: [] };
}

// ---------------------------------------------------------------- the whisper

export interface Seller {
  name: string;
  platinum: number;
  /** In-game sellers at any price for the same rank. */
  sellers: number;
  /** The whisper to copy; null for a name MyOrbiter builds no whisper for (core/whisper.ts). */
  whisper: string | null;
}


/**
 * The cheapest seller in game now for one copy at `rank` (null for things without ranks), from an
 * order book read with a GET; null when nobody in game sells it. Signed out, `me` is null and every
 * seller counts (crossplay can't be checked).
 */
export function cheapestSeller(book: readonly BookOrder[], item: string, rank: number | null, me: Me | null, defaultSubtype: string | null = null): Seller | null {
  const c = competitor({ rank, subtype: null }, [...book], me ?? { id: "" }, defaultSubtype);
  if (!c.lowest?.name) return null;
  const low = c.lowest;
  return { name: low.name!, platinum: low.platinum, sellers: c.sellers, whisper: tradeWhisper({ player: low.name!, action: "buy", item, platinum: low.platinum, rank, subtype: defaultSubtype, perTrade: low.perTrade, cyanStars: low.cyanStars, amberStars: low.amberStars }) };
}

// ---------------------------------------------------------------- the paste's fixes

/** Where a picked name went, or why it didn't (`why`; then `build` is the draft unchanged). */
export interface Placed {
  build: Build;
  slot: "aura" | "exilus" | "stance" | "mod" | "arcane" | null;
  why: string | null;
}

/**
 * A draft with a picked name put in the slot its kind takes, as the paste does: an arcane in the
 * first free arcane slot, an aura in the aura slot (or the second one, on an `item` that has two),
 * a stance in the stance slot (so capacity counts
 * them as the bonus they are), a mod given on an "Exilus:" line (`as`) in the exilus slot while
 * it's free, any other mod in the first empty mod slot (or appended while there's room). A name
 * already in the build, or one with no room, isn't put in, and `why` says so.
 */
export function placeIn(b: Build, path: string, c: Pick<CatalogItem, "category" | "compatName" | "type"> | null | undefined, as: Placed["slot"] = null, item: Pick<CatalogItem, "aura"> | null = null): Placed {
  const layout = slotLayout(b.kind, item);
  const no = (why: string): Placed => ({ build: b, slot: null, why });
  const name = (m: { path: string } | null | undefined) => m?.path === path;
  if (name(b.aura) || name(b.aura2) || name(b.exilus) || name(b.stance) || b.mods.some(name) || b.arcanes.some(name)) return no("it is in the build already");
  if (c?.category === "Arcanes") {
    if (!layout.arcanes) return no("this gear takes no arcanes");
    if (b.arcanes.length >= layout.arcanes) return no(`the ${layout.arcanes === 1 ? "arcane slot is" : `${layout.arcanes} arcane slots are`} taken`);
    return { build: { ...b, arcanes: [...b.arcanes, { path }] }, slot: "arcane", why: null };
  }
  const own = (c?.compatName ?? "").toUpperCase() === "AURA" ? "aura" : c?.type === "Stance Mod" ? "stance" : null;
  if (own) {
    if (!layout[own]) return no(`this gear has no ${own} slot`);
    if (own === "aura" && layout.aura2 && b.aura) return b.aura2 ? no("the 2 aura slots are taken") : { build: { ...b, aura2: { path } }, slot: own, why: null };
    if (b[own]) return no(`the ${own} slot is taken`);
    return { build: { ...b, [own]: { path } }, slot: own, why: null };
  }
  if (as === "exilus" && layout.exilus && !b.exilus) return { build: { ...b, exilus: { path } }, slot: "exilus", why: null };
  const mods = [...b.mods];
  const free = mods.findIndex((m) => !m);
  if (free >= 0) mods[free] = { path };
  else if (mods.length < layout.mods) mods.push({ path });
  else return no(`the ${layout.mods} mod slots are taken`);
  return { build: { ...b, mods }, slot: "mod", why: null };
}

// ---------------------------------------------------------------- the suggestion's loadout

/** An Archon shard in the grid: a build's own, or one of MyOrbiter's suggestion (always Tauforged). */
export interface ShardShow {
  colour: ShardColour;
  tauforged: boolean;
  stat: string | null;
  /** true: you hold one; false: you don't; null: not said (a build's own shards). */
  owned: boolean | null;
  /** Why it's there (MyOrbiter's suggestion). */
  reason?: string;
  /** How to make it from the plain shards you hold (Ascent Fusion). */
  fuse?: string;
}

/**
 * The shard slots a build shows: a warframe's five, from its own shards, else from MyOrbiter's
 * suggestion's loadout (always Tauforged). Other gear: only the shards it has.
 */
export function shardSlots(b: Pick<Build, "kind" | "shards">, loadout: Pick<Loadout, "shards"> | null | undefined): (ShardShow | null)[] {
  const own: ShardShow[] = b.shards.map((s) => ({ colour: s.colour, tauforged: s.tauforged, stat: s.stat ?? null, owned: null }));
  const picked: ShardShow[] = own.length
    ? own
    : (loadout?.shards ?? []).filter((p) => p.colour).map((p) => ({ colour: p.colour!, tauforged: true, stat: p.stat ?? null, owned: p.owned, reason: p.reason, ...(p.fuse ? { fuse: p.fuse } : {}) }));
  const n = b.kind === "warframe" ? 5 : picked.length;
  return Array.from({ length: n }, (_, i) => picked[i] ?? null);
}

/** A build's Helminth ability: its own, else MyOrbiter's suggestion's. */
export function helminthShow(b: Pick<Build, "helminth">, loadout: Pick<Loadout, "helminth"> | null | undefined): { ability: string; replaces: string; reason: string | null; owned: boolean | null } | null {
  if (b.helminth) return { ...b.helminth, reason: null, owned: null };
  const h = loadout?.helminth;
  return h?.ability && h.replaces ? { ability: h.ability, replaces: h.replaces, reason: h.reason, owned: h.owned } : null;
}

/** One line of "With it": what goes around the build, as picks with what you hold of each. */
export interface WithItLine {
  key: "element" | "companion" | "primer" | "support" | "arcanes" | "focus" | "set";
  label: string;
  picks: LoadoutPick[];
  /** A few plain words after the picks ("Corrosive, from Spores"; a set's cost). */
  text?: string;
  /** The line's tooltip: why, and where it was read. */
  title?: string;
  /** The element's shard colour. */
  colour?: ShardColour | null;
}

const SLOT_SHORT: Record<SlotKind, string> = { warframe: "frame", primary: "primary", secondary: "secondary", melee: "melee", companion: "companion", companionWeapon: "companion weapon" };

/**
 * MyOrbiter's suggestion's loadout as "With it" lines, shortest first: the kit's element, the
 * companion (or a primer instead), support weapons, arcane swaps the grid doesn't show, the Focus
 * school, then each mod set. Shards and the Helminth go in the grid, not here. `inBuild`: the
 * arcanes the build already slots (left out of the swaps).
 */
export function withItLines(loadout: Loadout | null | undefined, inBuild: readonly string[] = []): WithItLine[] {
  if (!loadout) return [];
  const out: WithItLine[] = [];
  const el = loadout.element;
  if (el) {
    const feeds = el.colour && el.stat ? `; a ${el.colour[0].toUpperCase()}${el.colour.slice(1)} shard feeds on it (${el.stat})` : el.note ? `; ${el.note}` : "";
    out.push({ key: "element", label: "Element", picks: [], text: `${kitElementName(el.element)}, from ${el.ability}`, title: `${el.ability} deals ${kitElementName(el.element)}${feeds}. Read from ${el.source}.`, colour: el.colour });
  }
  if (loadout.companion.length) out.push({ key: "companion", label: "Companion", picks: loadout.companion });
  if (loadout.primer?.length) out.push({ key: "primer", label: "Or a primer", picks: loadout.primer, title: "You bring one companion: this one instead, when priming status matters more." });
  if (loadout.weapons.length) out.push({ key: "support", label: "Support", picks: loadout.weapons });
  const swaps = loadout.arcanes.filter((a) => !a.path || !inBuild.includes(a.path));
  if (swaps.length) out.push({ key: "arcanes", label: "Arcane swap", picks: swaps });
  if (loadout.focus) out.push({ key: "focus", label: "Focus", picks: [loadout.focus] });
  for (const s of loadout.sets ?? []) {
    const picks: LoadoutPick[] = s.pieces.map((p) => ({ name: p.name, path: p.path, owned: p.owned, reason: `${p.aura ? "Aura slot" : `On your ${SLOT_SHORT[p.slotKind]}`}${p.replaces ? `, instead of ${p.replaces}` : ""}.`, tier: s.tier, source: s.source, on: p.aura ? "aura" : SLOT_SHORT[p.slotKind] }));
    if (s.companion) picks.push({ name: s.companion.name, path: s.companion.path, owned: s.companion.owned, reason: "The companion the set bonus needs.", tier: s.tier, source: s.source, on: "companion" });
    out.push({ key: "set", label: `${s.name} set`, picks, text: s.cost.replace(/;.*$/, ""), title: `${s.bonus}\n${s.reason}\nIt takes ${s.cost}` });
  }
  return out;
}

/** Riven stats as players write them ("CC · CD · MS"), by warframe.market slug. */
const RIVEN_SHORT: Record<string, string> = {
  critical_chance: "CC",
  critical_damage: "CD",
  multishot: "MS",
  "base_damage_/_melee_damage": "Dmg",
  status_chance: "SC",
  status_duration: "SD",
  "fire_rate_/_attack_speed": "FR",
  toxin_damage: "Toxin",
  heat_damage: "Heat",
  cold_damage: "Cold",
  electric_damage: "Elec",
  range: "Range",
  channeling_damage: "IC",
  critical_chance_on_slide_attack: "Slide CC",
  combo_duration: "Combo",
  channeling_efficiency: "Heavy eff",
  finisher_damage: "Finisher",
  zoom: "Zoom",
  ammo_maximum: "Ammo",
  recoil: "Recoil",
  magazine_capacity: "Mag",
  reload_speed: "Reload",
  projectile_speed: "Proj speed",
  punch_through: "PT",
  impact_damage: "Impact",
  puncture_damage: "Puncture",
  slash_damage: "Slash",
  damage_vs_corpus: "Corpus",
  damage_vs_grineer: "Grineer",
  damage_vs_infested: "Infested",
};
/** A riven stat in a word or two; melee's fire rate is attack speed. */
export const rivenShort = (s: Pick<IdealStat, "slug" | "stat">, melee = false): string => (s.slug === "fire_rate_/_attack_speed" && melee ? "AS" : (RIVEN_SHORT[s.slug] ?? s.stat));

/** Where a riven stat's place comes from, in words. */
export const BASIS_WORD: Record<IdealStat["basis"], string> = {
  rule: "MyOrbiter's rule",
  market: "what players pay most for on warframe.market",
  both: "MyOrbiter's rule, and what players pay most for on warframe.market",
};

// ---------------------------------------------------------------- tags

/** The tags on a set of builds, each once, in the order first seen. */
export function tagsIn(builds: readonly Pick<Build, "tags">[]): string[] {
  const out: string[] = [];
  for (const b of builds) for (const t of b.tags ?? []) if (!out.includes(t)) out.push(t);
  return out;
}

/** The builds carrying every tag picked (none picked: all of them). Tags compare without case. */
export function withTags<T extends { build: Pick<Build, "tags"> }>(rows: readonly T[], picked: readonly string[]): T[] {
  if (!picked.length) return [...rows];
  const want = picked.map((t) => t.toLowerCase());
  return rows.filter((r) => {
    const has = (r.build.tags ?? []).map((t) => t.toLowerCase());
    return want.every((t) => has.includes(t));
  });
}

/** Tags typed in a box ("Steel Path, support; Nuke") as a clean list: trimmed, each once, at most 12. */
export function parseTags(text: string): string[] {
  const out: string[] = [];
  for (const t of text.split(/[,;\n]/)) {
    const v = t.trim().replace(/\s+/g, " ").slice(0, 40);
    if (v && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v);
  }
  return out.slice(0, 12);
}

// ---------------------------------------------------------------- Nox's Frame's list

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A day in words, in UTC: "3 Nov 2026". */
export function dayOf(at: number): string {
  const d = new Date(at);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** A listed build's card date ("2026-11-01") as a time, or null. */
export function listedAt(date: string | null | undefined): number | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const at = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(at) ? at : null;
}

/**
 * What to say when an answer from Nox's Frame isn't fresh: a copy older than a week, served
 * because the site couldn't be read again ("Showing a copy from 27 Oct 2026: couldn't read Nox's
 * Frame again (timed out)"). Null when it's fresh from the site or from the week's cache.
 */
export function copyLine(a: { stale: boolean; error?: string; fetchedAt: number }): string | null {
  if (!a.stale && !a.error) return null;
  return `Showing a copy from ${dayOf(a.fetchedAt)}${a.error ? `: couldn't read Nox's Frame again (${errorText(a.error)})` : ""}`;
}

/** The saved build that came from this page (by its address), if any. */
export function savedFrom<T extends Pick<Build, "source">>(builds: readonly T[], url: string): T | undefined {
  return builds.find((b) => isSite(b.source) && b.source.url === url);
}

/**
 * An item's Nox's Frame list as it shows: its rows (`showOld`: the older ones too), how many are
 * hidden for their age (`old`), and how many of those the page doesn't count itself (`hidden`: not
 * opened yet; an opened one is among the page's builds, see hiddenByAge). One of the item's saved
 * builds is the player's own: its row always shows, and is never counted.
 */
export function noxRows<T extends Pick<NoxListed, "url" | "date" | "votes" | "opened">>(all: readonly T[], saved: readonly Build[], item: string, maxAgeDays: number, now: number, showOld: boolean): { shown: T[]; old: number; hidden: number } {
  const top = noxTopListed(all, maxAgeDays, now).shown;
  const own = saved.filter((b) => b.item === item);
  const old = top.filter((l) => !noxListedWithinAge(l, maxAgeDays, now) && !savedFrom(own, l.url));
  return { shown: showOld ? top : top.filter((l) => !old.includes(l)), old: old.length, hidden: old.filter((l) => !l.opened).length };
}

/** Slots the Arsenal grid shows empty: its mod slots counted, the aura, stance, exilus and arcane slots named apart. */
export interface EmptySlots {
  mods: number;
  others: string[];
}

/** The slots `b` leaves empty on `item`: the mod slots (as the suggestion's own sentence counts them), then the rest by name. */
export function emptySlots(b: Build, item: Pick<CatalogItem, "aura"> | null = null): EmptySlots {
  const l = slotLayout(b.kind, item);
  let mods = 0;
  for (let i = 0; i < l.mods; i++) if (!b.mods[i]) mods++;
  const others: string[] = [];
  if (l.aura && !b.aura) others.push("the aura");
  if (l.aura2 && !b.aura2) others.push("the second aura");
  if (l.stance && !b.stance) others.push("the stance");
  if (l.exilus && !b.exilus) others.push("the exilus");
  const arcanes = Math.max(0, l.arcanes - b.arcanes.length);
  if (arcanes) others.push(`${arcanes} arcane slot${arcanes === 1 ? "" : "s"}`);
  return { mods, others };
}

/** Nothing left to get: said with the slots that stay empty, each named, so it never reads as a full build. */
export function haveAllWord(empty: EmptySlots): string {
  const named = [...(empty.mods ? [`${empty.mods} mod slot${empty.mods === 1 ? "" : "s"}`] : []), ...empty.others];
  return `You have everything it takes${named.length ? ` · empty: ${named.join(", ")}` : ""}`;
}
