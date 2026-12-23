// Reading a build from pasted text: a build page copied whole, a list in a message, a line in chat.
//
// The text is read line by line. Labels ("Aura:", "Exilus:", "Arcanes:", "Shards:", "Helminth:")
// say what follows; forma counts, "Orokin Reactor/Catalyst", adapters, Archon Shards, Helminth
// ("Nourish replacing Molt") and the game update are taken out wherever they are; what's left is
// split at commas, semicolons, bullets and the like, and each piece is read for mod and arcane
// names (longest first), with any rank next to them ("R10", "rank 5", "(3/5)", "[10]", "max").
// Pieces that look like a name but aren't one come back unmatched, with suggestions: nothing is
// guessed silently.

import type { CatalogItem } from "../types";
import { gearKindOf, slotLayout } from "./gear";
import { matchName, nameIndex, normName, type Matched, type NameIndex, type Unmatched } from "./match";
import { canonicalTag, onlyTags, tagsInText } from "./tags";
import { newBuildId, type Build, type BuildHelminth, type BuildShard, type BuildSourceRef, type GearKind, type ShardColour } from "./types";

export type SlotRole = "aura" | "exilus" | "stance" | "mod" | "arcane";

/** A name read and matched: where it went, at what rank (null: max). */
export type ReadName = Matched & { as: SlotRole; rank: number | null };

export interface PasteResult {
  /** The build as read: source "pasted" unless given, not saved anywhere yet. */
  build: Build;
  /** Every mod and arcane read, in order. */
  matched: ReadName[];
  /** Pieces that look like names but match nothing that fits (with suggestions). */
  unmatched: Unmatched[];
  /** Matched but not placed: an aura past the item's slots, more mods than slots, a name given twice. */
  leftOut: { name: string; path: string; why: string }[];
  /** Things worth saying: what was assumed, what was skipped (a riven, notes). */
  notes: string[];
}

export interface PasteOptions {
  now?: number;
  /** The kind of gear, when the item's catalog entry doesn't say (an exalted weapon). */
  kind?: GearKind;
  title?: string;
  source?: BuildSourceRef;
  /** Copies you hold of a path (heldCount): between same-name catalog entries, the one you have wins. */
  held?: (path: string) => number;
}

const LABEL = /^\s*(?:[-*•·▪►>]+\s*|\d{1,2}\s*[.)]\s*)?(aura|exilus|stance|arcanes?|mods?|archon\s+shards?|shards?|helminth|subsumed?|slot\s*\d{1,2}|forma|notes?|description|tags?)\s*(?:\([^)]*\)\s*)?[:\-–—=]\s*/i;
/** How a list for a frame with two aura slots can head them ("Auras:", "Aura 2:", "Second aura:"): read on such a frame only. */
const AURAS_LABEL = /^\s*(?:[-*•·▪►>]+\s*|\d{1,2}\s*[.)]\s*)?(auras|aura\s*[12]|(?:second|2nd)\s+aura)\s*(?:\([^)]*\)\s*)?[:\-–—=]\s*/i;
const BULLET = /^\s*(?:[-*•·▪►>]+|\d{1,2}\s*[.)])\s*/;
const RANK = /\b(?:r|rank|lvl|lv|level)\s*(?:[:.]\s*)?(\d{1,2})\b|\((\d{1,2})\s*\/\s*\d{1,2}\)|\[(\d{1,2})\]|\b(max(?:ed)?(?:\s+rank)?|unranked)\b/gi;
const SHARD = /(?:(?<!\b(?:r|rank|lvl|lv|level)\s*[:.]?\s*)\b(\d)\s*(?:[x×]\s*)?)?(tauforged\s+)?(crimson|azure|amber|violet|topaz|emerald)(?:\s+archon)?\s+shards?(?:\s*[x×]\s*(\d))?(?:\s*(?::|=|-|–|—|→|->|\(|\bfor\b)\s*([^,;()\n\s](?:[^,;()\n]*[^,;()\n\s])?))?\)?/gi;
const SHARD_LOOSE = /(?:(?<!\b(?:r|rank|lvl|lv|level)\s*[:.]?\s*)\b(\d)\s*(?:[x×]\s*)?)?(tauforged\s+)?(crimson|azure|amber|violet|topaz|emerald)\b(?:\s*[x×]\s*(\d))?(?:\s*(?::|=|-|–|—|→|->|\()\s*([^,;()\n\s](?:[^,;()\n]*[^,;()\n\s])?))?\)?/gi;
const HELMINTH = /([A-Za-z][\w'’ ]*?)\s+(?:replac(?:es|ing|ed)|in place of|instead of|over|on|→|->)\s+([A-Za-z0-9][\w'’ ]*?)(?=\s*(?:[,;.)(]|$))/i;
/**
 * A Helminth phrase on a line that doesn't say "Helminth" ("Roar replacing Rhino Stomp"): only these
 * verbs, and only between names that aren't mods or arcanes (see parsePaste). "X instead of Y"
 * without the word is never one: it is a mod swap.
 */
const HELMINTH_BARE = /([A-Za-z][\w'’ ]*?)\s+(?:replac(?:es|ing|ed)|in place of)\s+([A-Za-z0-9][\w'’ ]*?)(?=\s*(?:[,;.)(]|$))/i;
/** A mod swap inside one piece of a line: the names before it are offered in place of the one after. */
const SWAP = /\s(?:instead\s+of|in\s+place\s+of|replac(?:es|ing|ed))\s/i;
/**
 * The longest stretch HELMINTH reads. A real Helminth phrase runs to a few dozen characters ("Roar
 * replacing Rhino Stomp"); on a long stretch built for it ("helminth a on a on … !") the pattern
 * backtracks over every " on " from every start, and the page, the only thread, hangs.
 */
const HELMINTH_MAX = 200;

/**
 * HELMINTH on `line`, one stretch between `,;.()` at a time. No match can take in one of those
 * characters, so the first match is the one HELMINTH finds on the whole line; a stretch longer than
 * HELMINTH_MAX is passed over.
 */
function helminthIn(line: string, re: RegExp = HELMINTH, skip: (h: RegExpExecArray) => boolean = () => false): RegExpExecArray | null {
  const stretch = /[^,;.()]+/g;
  for (let s = stretch.exec(line); s; s = stretch.exec(line)) {
    if (s[0].length > HELMINTH_MAX) continue;
    const h = re.exec(s[0]);
    if (h && !skip(h)) {
      h.index += s.index;
      return h;
    }
  }
  return null;
}
/** Words around names that aren't names. */
const FILLER = new Set(["and", "or", "the", "a", "an", "for", "with", "on", "in", "to", "of", "my", "your", "x", "slot", "slots", "mod", "mods", "arcane", "arcanes", "build", "optional", "alt", "alternative", "alternatively", "core", "recommended", "swap", "replace", "instead", "use", "using", "if", "you", "have", "need", "flex", "then", "also", "plus", "is", "it", "this", "can", "be", "any", "other", "e", "g", "eg", "i", "e.g", "etc", "no", "not", "yes", "maybe"]);

const blank = (s: string, start: number, end: number) => s.slice(0, start) + " ".repeat(end - start) + s.slice(end);

/** Takes out every match of `re` (global) from `s`, calling `f` for each; returns what's left. */
function takeAll(s: string, re: RegExp, f: (m: RegExpExecArray) => void): string {
  re.lastIndex = 0;
  let out = s;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    f(m);
    out = blank(out, m.index, m.index + m[0].length);
    if (m[0].length === 0) re.lastIndex++;
  }
  return out;
}

interface Token {
  norm: string;
  start: number;
  end: number;
  cap: boolean;
}

function tokens(s: string): Token[] {
  const out: Token[] = [];
  const re = /[^\s()[\]{}:"“”,;|]+/g;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const parts = normName(m[0]).split(" ").filter(Boolean);
    for (const p of parts) out.push({ norm: p, start: m.index, end: m.index + m[0].length, cap: /^[A-Z0-9]/.test(m[0].replace(/^[^A-Za-z0-9]+/, "")) });
  }
  return out;
}

/** Whether a normalised phrase is a name (exactly, Flawed, or through an alias matchName knows). */
function known(phrase: string, idx: NameIndex): boolean {
  const k = phrase.startsWith("flawed ") ? phrase.slice(7) : phrase;
  if (idx.byName.has(k)) return true;
  if (/^prime (?!d)/.test(k) && idx.byName.has(k.replace(/^prime /, "primed "))) return true;
  if (/^umbra (?!l)/.test(k) && idx.byName.has(k.replace(/^umbra /, "umbral "))) return true;
  if (/^galv /.test(k) && idx.byName.has(k.replace(/^galv /, "galvanized "))) return true;
  if (/^galvanised /.test(k) && idx.byName.has(k.replace(/^galvanised /, "galvanized "))) return true;
  // "Energize" for Arcane Energize, but not one short common word on its own.
  if (k.length > 5 && idx.byName.get(`arcane ${k}`)?.some((c) => c.category === "Arcanes")) return true;
  return false;
}

/**
 * Whether one side of a "X replacing Y" phrase is a mod or arcane name: the whole of it, its rank
 * and filler words aside. Only the whole: an ability's name can hold a mod's ("Primal Fury" holds
 * "Fury", "Electric Shield" a "Shield"), and that one is still an ability.
 */
function isModName(text: string, idx: NameIndex): boolean {
  const words = normName(text.replace(RANK, " ")).split(" ").filter((w) => w && !FILLER.has(w));
  return words.length > 0 && known(words.join(" "), idx);
}

const COLOURS: ShardColour[] = ["crimson", "azure", "amber", "violet", "topaz", "emerald"];

/**
 * The most of a paste that's read. A whole build page runs to a few thousand characters; the paste
 * dialog reads the text again after each key, and some patterns below take time that grows with
 * the square of a long line's length (ranks are blanked out one by one).
 */
export const PASTE_MAX = 20_000;

/** Reads pasted text into a build for `item`. `catalog`: the model's catalogByUnique (or the catalog list). */
export function parsePaste(text: string, item: CatalogItem, catalog: ReadonlyMap<string, CatalogItem> | readonly CatalogItem[], opts: PasteOptions = {}): PasteResult {
  const kind = opts.kind ?? gearKindOf(item);
  if (!kind) throw new Error(`${item.name} takes no build`);
  const idx = nameIndex(catalog);
  const ownWords = [item.name, item.name.replace(/\s+(Prime|Umbra|Vandal|Wraith|Prisma)$/, ""), ...(item.abilities ?? []).map((a) => a.name)].map(normName).filter(Boolean);
  const layout = slotLayout(kind, item);
  const now = opts.now ?? Date.now();
  /**
   * `swapFor`: offered in place of that name ("Vitality instead of Redirection"), not part of the
   * build as listed. `swappedOut`: the name a swap is for, which may be listed already.
   * `second`: read on a line for the second aura slot ("Aura 2:").
   */
  const read: { m: Matched; role: SlotRole; rank: number | null; swapFor?: string; swappedOut?: boolean; second?: boolean }[] = [];
  const unmatched: Unmatched[] = [];
  const notes: string[] = [];
  const shards: BuildShard[] = [];
  let helminth: BuildHelminth | null = null;
  /** The Helminth kept came from a line that says "Helminth" (or "subsume"): one that doesn't never replaces it. */
  let helminthSaid = false;
  // Set inside callbacks: typed wide so the checker doesn't narrow them to their first value.
  let forma = null as number | null;
  let umbraForma = 0 as number;
  let catalyst = null as boolean | null;
  const adapters: { exilus?: boolean; arcane?: boolean } = {};
  let gameUpdate = undefined as string | undefined;
  const labelTags: string[] = [];
  if (text.length > PASTE_MAX) {
    text = text.slice(0, PASTE_MAX);
    notes.push(`Only the first ${PASTE_MAX.toLocaleString("en-US")} characters were read.`);
  }

  const addShards = (m: RegExpExecArray) => {
    const n = Math.min(5, Math.max(1, Number(m[1] ?? m[4] ?? 1)));
    const colour = m[3].toLowerCase() as ShardColour;
    if (!COLOURS.includes(colour)) return;
    const stat = m[5]?.trim();
    for (let i = 0; i < n; i++) shards.push({ colour, tauforged: !!m[2], ...(stat ? { stat } : {}) });
  };

  for (const raw of text.split(/\r?\n/)) {
    let line = raw;
    if (!line.trim()) continue;
    let label: string | null = null;
    let second = false;
    const lm = LABEL.exec(line);
    if (lm) {
      label = lm[1].toLowerCase().replace(/^archon\s+/, "").replace(/^(arcane|mod|shard)s$/, "$1").replace(/\s*\d+$/, "");
      line = line.slice(lm[0].length);
    } else if (layout.aura2) {
      const am = AURAS_LABEL.exec(line);
      if (am) {
        label = "aura";
        second = /2|second/i.test(am[1]);
        line = line.slice(am[0].length);
      }
    }
    if (label === "note" || label === "notes" || label === "description") continue;
    if (label === "tag" || label === "tags") {
      for (const t of line.split(/[,;|]/)) if (t.trim()) labelTags.push(canonicalTag(t).slice(0, 40));
      continue;
    }

    // Taken out wherever they are.
    line = takeAll(line, /\b(?:update|u)\s*(\d{2}(?:\.\d{1,2}){0,2})\b/gi, (m) => (gameUpdate ??= m[1]));
    line = takeAll(line, /(\d{1,2})\s*(?:[x×]\s*)?(umbral?\s+)?formas?\b/gi, (m) => {
      if (m[2]) umbraForma = Math.max(umbraForma, Number(m[1]));
      else forma = Math.max(forma ?? 0, Number(m[1]));
    });
    line = takeAll(line, /\b(umbral?\s+)?formas?\s*[:x×]\s*(\d{1,2})\b/gi, (m) => {
      if (m[1]) umbraForma = Math.max(umbraForma, Number(m[2]));
      else forma = Math.max(forma ?? 0, Number(m[2]));
    });
    if (label === "forma") {
      const n = /^\s*(\d{1,2})\b/.exec(line);
      if (n) forma = Math.max(forma ?? 0, Number(n[1]));
      continue;
    }
    line = takeAll(line, /\b(?:no|without|w\/o|doesn'?t need(?: an?)?)\s+(?:an?\s+)?(?:orokin\s+)?(?:reactor|catalyst|potato)\b/gi, () => (catalyst = false));
    line = takeAll(line, /\b(?:orokin\s+)?(?:reactor|catalyst)\b|\bpotato(?:ed)?\b/gi, () => (catalyst ??= true));
    line = takeAll(line, /\bexilus\s+(?:warframe\s+|weapon\s+)?adapter\b/gi, () => (adapters.exilus = true));
    line = takeAll(line, /\b(?:(?:primary|secondary|melee|amp|arch-?gun)\s+)?arcane\s+adapter\b/gi, () => (adapters.arcane = true));
    line = takeAll(line, SHARD, addShards);
    if (label === "shard") {
      line = takeAll(line, SHARD_LOOSE, addShards);
      continue;
    }
    // A Helminth line: one that says so, or "Ability replacing Ability" between names that aren't
    // mods or arcanes. "Vitality instead of Redirection" and "Vitality replacing Redirection" are
    // mod swaps, read below.
    const says = label === "helminth" || label === "subsume" || label === "subsumed" || /helminth|subsum/i.test(line);
    if (says || /replac|in place of/i.test(line)) {
      // Between mod or arcane names it is a mod swap: on a bare line with one of them a name, on a
      // line that says "Helminth" with both ("Helminth: Roar; Vitality instead of Intensify"; an
      // ability that shares a mod's name, "Helminth: Blessing replacing …", is still read).
      const h = helminthIn(line, says ? HELMINTH : HELMINTH_BARE, (m) => (says ? isModName(m[1], idx) && isModName(m[2], idx) : isModName(m[1], idx) || isModName(m[2], idx)));
      if (h) {
        const ability = h[1].replace(/^(?:helminth|subsume[ds]?|use|with)\s+/i, "").trim();
        const replaces = abilityName(item, h[2].trim());
        if (kind !== "warframe") notes.push(`Helminth (${ability}) is only for warframes: left out.`);
        else if (helminth && (helminthSaid || !says)) notes.push(`A second Helminth line (${ability} replacing ${replaces.name}) was left out: the first one, ${helminth.ability} replacing ${helminth.replaces}, is kept.`);
        else {
          if (helminth) notes.push(`The Helminth line (${ability} replacing ${replaces.name}) is kept over ${helminth.ability} replacing ${helminth.replaces}, which didn't say "Helminth".`);
          helminth = { ability, replaces: replaces.name };
          helminthSaid = says;
          if (!replaces.known && item.abilities?.length) notes.push(`${replaces.name} isn't one of ${item.name}'s abilities as MyOrbiter knows them: check the Helminth line.`);
        }
        line = blank(line, h.index, h.index + h[0].length);
      } else if (label === "helminth" || label === "subsume" || label === "subsumed") {
        const said = raw.trim();
        notes.push(`Couldn't read the Helminth line "${said.length > 120 ? `${said.slice(0, 120)}…` : said}": say it as "Ability replacing Ability".`);
        // A mod swap on it is still read; the part before it was the Helminth ability, said above.
        const swap = SWAP.exec(line);
        if (!swap) continue;
        const cut = Math.max(line.lastIndexOf(";", swap.index), line.lastIndexOf(",", swap.index));
        if (cut < 0) continue;
        line = blank(line, 0, cut + 1);
      }
    }

    // A rank after a dash belongs to the name before it ("Primed Continuity - R5"): the dash doesn't split them.
    line = line.replace(/\s[-–—]\s+(?=(?:(?:r|rank|lvl|lv|level)\s*[:.]?\s*\d{1,2}\b|\(\d{1,2}\s*\/|\[\d{1,2}\]|max(?:ed)?\b|unranked\b))/gi, "   ");
    const role: SlotRole | null = label === "aura" || label === "exilus" || label === "stance" ? label : label === "arcane" ? "arcane" : null;
    for (let chunk of line.split(/[,;|\t•·]|\s[-–—]\s|\s\/\s|\s\+\s/)) {
      chunk = chunk.replace(BULLET, "");
      if (!chunk.trim()) continue;
      let chunkRole = role;
      if (/\(\s*exilus\s*\)|\bexilus\b/i.test(chunk)) {
        chunkRole = "exilus";
        chunk = chunk.replace(/\(\s*exilus\s*\)|\bexilus\b/gi, (s) => " ".repeat(s.length));
      }
      if (/\briven\b/i.test(chunk)) {
        if (!notes.includes("A riven was listed: MyOrbiter doesn't check rivens.")) notes.push("A riven was listed: MyOrbiter doesn't check rivens.");
        continue;
      }
      // Ranks, by where they sit, then blanked so they aren't read as names.
      const ranks: { at: number; rank: number | null }[] = [];
      chunk = takeAll(chunk, RANK, (m) => ranks.push({ at: m.index, rank: m[4] ? (/unranked/i.test(m[4]) ? 0 : null) : Number(m[1] ?? m[2] ?? m[3]) }));
      // A mod swap ("Vitality instead of Redirection"): the verb is taken out, and where it stood kept.
      const sw = SWAP.exec(chunk);
      const swapAt = sw ? sw.index : -1;
      if (sw) chunk = blank(chunk, sw.index, sw.index + sw[0].length);
      const toks = tokens(chunk);
      if (!toks.length) continue;
      const prose = toks.length > 8 && !label;
      // Names, longest first from each word. A real name that doesn't fit this gear is still a
      // name: it's reported, and its words aren't read again.
      const spans: { from: number; to: number; m: Matched | null }[] = [];
      for (let i = 0; i < toks.length; ) {
        let len = Math.min(idx.maxWords + 2, toks.length - i);
        for (; len >= 1; len--) {
          const ws = toks.slice(i, i + len);
          // In a sentence, a one-word name counts only when it's written with a capital ("Rage", not "rage").
          if (prose && len === 1 && !ws[0].cap) continue;
          if (len === 1 && FILLER.has(ws[0].norm)) continue;
          if (known(ws.map((t) => t.norm).join(" "), idx)) break;
        }
        if (len < 1) {
          i++;
          continue;
        }
        const m = matchName(chunk.slice(toks[i].start, toks[i + len - 1].end), idx, item, kind, "any", opts.held);
        if (!m.ok) unmatched.push(chunkRole ? { ...m, as: chunkRole } : m);
        spans.push({ from: i, to: i + len, m: m.ok ? m : null });
        i += len;
      }
      // What's left between names: unmatched if it looks like a name of its own.
      if (!prose) {
        let i = 0;
        const runs: Token[][] = [];
        let run: Token[] = [];
        for (const s of [...spans, { from: toks.length, to: toks.length, m: null }]) {
          for (; i < s.from; i++) run.push(toks[i]);
          if (run.length) runs.push(run);
          run = [];
          i = s.to;
        }
        for (const r of runs) {
          const words = r.filter((t) => !FILLER.has(t.norm) && /[a-z]/.test(t.norm));
          if (!words.length) continue;
          const looksLikeName = (spans.length === 0 && r.length <= 6) || (words.some((t) => t.cap) && r.length <= 5);
          if (!looksLikeName) continue;
          // The item's own name or one of its abilities: a title or a description, not a mod.
          const runText = ` ${r.map((t) => t.norm).join(" ")} `;
          if (ownWords.some((w) => runText.includes(` ${w} `))) continue;
          // Only tag words ("Steel Path nuke"): what the build is for, not a mod.
          if (onlyTags(chunk.slice(r[0].start, r[r.length - 1].end))) continue;
          // Without the filler at either end, or a trailing "?" or "!". The look-behind starts the
          // run of marks only at its first one, so a long run is read once, not from each mark.
          const first = r.findIndex((t) => !FILLER.has(t.norm));
          const last = r.length - 1 - [...r].reverse().findIndex((t) => !FILLER.has(t.norm));
          const textRun = chunk.slice(r[first].start, r[last].end).trim().replace(/(?<![?!.…])[?!.…]+$/, "");
          const m = matchName(textRun, idx, item, kind, "any", opts.held);
          if (!m.ok) unmatched.push(chunkRole ? { ...m, as: chunkRole } : m);
          else spans.push({ from: toks.indexOf(r[0]), to: toks.indexOf(r[r.length - 1]) + 1, m });
        }
      }
      const found = spans.filter((s): s is { from: number; to: number; m: Matched } => !!s.m).sort((a, b) => a.from - b.from);
      // The name a swap's names are offered in place of: the first one after the verb.
      const swappedOut = swapAt >= 0 ? found.find((s) => toks[s.from].start > swapAt)?.m.name : undefined;
      for (const s of found) {
        const own = ranks.filter((r) => nearest(found, toks, r.at) === s);
        const rank = own.length ? own[own.length - 1].rank : null;
        const it = s.m.item;
        const r: SlotRole =
          it.category === "Arcanes" ? "arcane"
          : (it.compatName ?? "").toUpperCase() === "AURA" ? "aura"
          : it.type === "Stance Mod" ? "stance"
          : chunkRole === "exilus" ? "exilus"
          : "mod";
        const swapFor = swappedOut && toks[s.from].start < swapAt ? swappedOut : undefined;
        const out = !!swappedOut && toks[s.from].start > swapAt;
        read.push({ m: s.m, role: r, rank: rank != null && it.maxRank != null ? Math.min(rank, it.maxRank) : rank, ...(swapFor ? { swapFor } : {}), ...(out ? { swappedOut: true } : {}), ...(second ? { second } : {}) });
      }
    }
  }

  // Into slots, in the order read.
  const build: Build = {
    id: newBuildId(now),
    item: item.uniqueName,
    kind,
    mods: [],
    arcanes: [],
    // Archon Shards go on warframes only: on other gear they are said (below), not kept.
    shards: kind === "warframe" ? shards.slice(0, 5) : [],
    source: opts.source ?? "pasted",
    importedAt: now,
  };
  if (opts.title) build.title = opts.title;
  // Tags: a "Tags:" line as written, then the tags the title and text name.
  const tags = [...labelTags, ...tagsInText(text, opts.title)].filter((t, k, all) => all.findIndex((x) => x.toLowerCase() === t.toLowerCase()) === k).slice(0, 12);
  if (tags.length) build.tags = tags;
  const leftOut: PasteResult["leftOut"] = [];
  const matched: ReadName[] = [];
  const used = new Set<string>();
  const place = (x: (typeof read)[number], as: SlotRole, second = false) => {
    const mod = x.rank == null ? { path: x.m.path } : { path: x.m.path, rank: x.rank };
    if (second) build.aura2 = mod;
    else if (as === "aura" || as === "exilus" || as === "stance") build[as] = mod;
    else if (as === "arcane") build.arcanes.push(mod);
    else build.mods.push(mod);
    matched.push({ ...x.m, as, rank: x.rank });
  };
  const exilusFree = () => layout.exilus && !build.exilus;
  // The build as listed first; a name offered in a swap is then said, unless it is in the build already.
  for (const x of read.filter((r) => !r.swapFor)) {
    if (used.has(x.m.path)) {
      if (x.swappedOut) continue;
      if (!leftOut.some((l) => l.path === x.m.path)) leftOut.push({ name: x.m.name, path: x.m.path, why: "listed twice" });
      continue;
    }
    used.add(x.m.path);
    const out = (why: string) => leftOut.push({ name: x.m.name, path: x.m.path, why });
    if (x.role === "aura") {
      if (x.second && !build.aura2) place(x, "aura", true);
      else if (layout.aura && !build.aura) place(x, "aura");
      else if (layout.aura2 && !build.aura2) place(x, "aura", true);
      else out(layout.aura2 ? "only 2 aura slots" : layout.aura ? "a second aura" : "no aura slot");
    }
    else if (x.role === "stance") layout.stance && !build.stance ? place(x, "stance") : out(layout.stance ? "a second stance" : "no stance slot");
    else if (x.role === "arcane") build.arcanes.length < layout.arcanes ? place(x, "arcane") : out(layout.arcanes ? `only ${layout.arcanes} arcane slot${layout.arcanes === 1 ? "" : "s"}` : "no arcane slot");
    else if (x.role === "exilus" && exilusFree()) place(x, "exilus");
    else if (build.mods.length < layout.mods) place(x, "mod");
    else if (exilusFree()) {
      place(x, "exilus");
      notes.push(`More mods than ${layout.mods} slots: ${x.m.name} was put in the exilus slot. Check it's one that goes there.`);
    } else out(`no slot left (${layout.mods} mod slots)`);
  }
  for (const x of read.filter((r) => r.swapFor)) {
    if (used.has(x.m.path)) continue;
    used.add(x.m.path);
    leftOut.push({ name: x.m.name, path: x.m.path, why: `a swap for ${x.swapFor}` });
  }
  while (build.mods.length < layout.mods) build.mods.push(null);
  if (forma != null || umbraForma) build.forma = (forma ?? 0) + umbraForma;
  if (umbraForma) notes.push(`${umbraForma} of the Forma ${umbraForma === 1 ? "is" : "are"} Umbra Forma.`);
  if (catalyst != null) build.catalyst = catalyst;
  if (adapters.exilus || adapters.arcane) build.adapters = adapters;
  if (helminth) build.helminth = helminth;
  if (gameUpdate) build.gameUpdate = gameUpdate;
  if (shards.length > 5 && kind === "warframe") notes.push(`${shards.length} Archon Shards listed: a warframe takes five, the first five were kept.`);
  if (shards.length && kind !== "warframe") notes.push("Archon Shards go on warframes only: left out.");
  return { build, matched, unmatched: dedupe(unmatched), leftOut, notes };
}

/** The matched name a rank at `at` belongs to: the closest one before it, else the first after. */
function nearest<T extends { from: number; to: number }>(spans: T[], toks: Token[], at: number): T | null {
  let before: T | null = null;
  let after: T | null = null;
  for (const s of spans) {
    const end = toks[s.to - 1].end;
    if (end <= at) before = s;
    else if (!after && toks[s.from].start >= at) after = s;
  }
  return before ?? after;
}

function dedupe(xs: Unmatched[]): Unmatched[] {
  const seen = new Set<string>();
  return xs.filter((x) => {
    const k = normName(x.text);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** An ability of the item by name or number ("3", "third", "ability 2"), as the catalog writes it. */
function abilityName(item: CatalogItem, text: string): { name: string; known: boolean } {
  const abilities = item.abilities ?? [];
  const ord: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, "1st": 1, "2nd": 2, "3rd": 3, "4th": 4 };
  const n = /^(?:ability\s*)?(\d|first|second|third|fourth|1st|2nd|3rd|4th)(?:\s+ability)?$/i.exec(text);
  if (n) {
    const i = (ord[n[1].toLowerCase()] ?? Number(n[1])) - 1;
    if (abilities[i]) return { name: abilities[i].name, known: true };
  }
  const k = normName(text);
  const a = abilities.find((x) => normName(x.name) === k);
  return a ? { name: a.name, known: true } : { name: text, known: false };
}
