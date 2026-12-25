// Builds public/data/overframe/popular.json from Overframe's build lists, as collected in a
// browser (see public/data/overframe/README.md), and matches each build's item name to
// MyOrbiter's catalog. Run with tsx:
//
//   npx tsx scripts/overframe-popular.ts <collected.json> <catalog.json> [collected ISO date] [--previous <popular.json>]
//
// <collected.json> is an array of { id, path, title, item, author, score, formas, created, updated,
// patch, category, itemId }: the list pages' fields only, never a build page's contents. `itemId`
// is the number Overframe's list gives the build's item (its page is /items/arsenal/<itemId>/…).
// The catalog is TennoScope's catalog/catalog-generation.json (or a dev bundle's, { catalog: [...] }).
//
// --previous: the list file as it was before this refresh. It was matched against a catalog, so it
// records which item name in which list is which catalog path: an item it matched keeps that path
// (unless it gave the same name two paths, a clash, which is reported and not carried over), and
// only the other items are looked up in <catalog.json>. When the catalog would give a carried item
// another path, the carried one is kept and the case reported.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { normName } from "../src/lib/core/builds/match";
import { buildKindOf } from "../src/lib/core/buildsPage";
import type { CatalogItem } from "../src/lib/core/types";
import type { GearKind } from "../src/lib/core/builds";
import { OVERFRAME_CATEGORIES, OVERFRAME_PERMISSION, OVERFRAME_SOURCE, type OverframeCategory, type OverframeFile, type OverframeListed } from "../src/lib/core/builds/overframeList";

/** A collected row: the list's fields, before matching. */
export type OverframeRow = Omit<OverframeListed, "uniqueName"> & { category: OverframeCategory };

/** The gear kinds each of Overframe's list pages holds (its Companions tab is "sentinels"). */
const KINDS: Record<OverframeCategory, GearKind[]> = {
  warframes: ["warframe", "necramech", "exalted"],
  "primary-weapons": ["primary", "exalted"],
  "secondary-weapons": ["secondary", "exalted"],
  "melee-weapons": ["melee", "exalted"],
  archwing: ["archwing", "archgun", "archmelee"],
  sentinels: ["companion", "companionWeapon"],
};

/** Overframe's names that MyOrbiter's catalog spells differently (checked by hand). */
const ALIASES: Record<string, string> = {};
/** Names the catalog holds twice for the same kind, and the one players build (checked by hand). */
const CHOSEN: Record<string, string> = {
  // The other is Doppelganger's copy (TnDoppelgangerGrimoire).
  grimoire: "/Lotus/Weapons/Tenno/Grimoire/TnGrimoire",
};

/** What matching found, for the report. */
export interface OverframeMatchReport {
  matched: number;
  /** Builds whose path came from the previous list. */
  carried: number;
  /** Builds whose path came from the catalog. */
  fromCatalog: number;
  /** "item (category)" → builds, for items matched nowhere: kept by name. */
  unmatched: Map<string, number>;
  /** "item (category)" → the paths the previous list gave it: not carried over. */
  clashes: Map<string, string[]>;
  /** "item (category)" → the carried path and the catalog's other one: the carried one is kept. */
  differs: Map<string, { kept: string; catalog: string }>;
}

const key = (item: string, category: string): string => `${normName(item)}\u0000${category}`;
const label = (item: string, category: string): string => `${item} (${category})`;

/**
 * Matches each row's item to a catalog path: first by the previous list (same item name and list,
 * one path only), then by the catalog (by name, among the kinds that list holds), else none.
 * Sorted by votes. Pure: the command below reads the files and writes the result.
 */
export function matchOverframeRows(rows: OverframeRow[], catalog: CatalogItem[], previous: Pick<OverframeListed, "item" | "category" | "uniqueName">[] = []): { builds: OverframeListed[]; report: OverframeMatchReport } {
  const byName = new Map<string, { unique: string; kind: GearKind }[]>();
  for (const c of catalog) {
    const kind = buildKindOf(c);
    if (!kind || !c.name) continue;
    const k = normName(c.name);
    const list = byName.get(k) ?? [];
    list.push({ unique: c.uniqueName, kind });
    byName.set(k, list);
  }
  const fromCatalog = (b: OverframeRow): { unique: string } | null => {
    const want = normName(ALIASES[b.item] ?? b.item);
    const all = byName.get(want) ?? [];
    const fits = all.filter((x) => KINDS[b.category].includes(x.kind));
    const chosen = CHOSEN[want] ? fits.find((x) => x.unique === CHOSEN[want]) : undefined;
    return chosen ?? (fits.length === 1 ? fits[0] : fits.length === 0 && all.length === 1 ? all[0] : null);
  };
  const catalogCount = (b: OverframeRow): number => (byName.get(normName(ALIASES[b.item] ?? b.item)) ?? []).length;

  // The previous list's paths, by item name and list.
  const before = new Map<string, Set<string>>();
  for (const p of previous) {
    if (!p.uniqueName || !p.item || !p.category) continue;
    const k = key(p.item, p.category);
    const set = before.get(k) ?? new Set<string>();
    set.add(p.uniqueName);
    before.set(k, set);
  }

  const report: OverframeMatchReport = { matched: 0, carried: 0, fromCatalog: 0, unmatched: new Map(), clashes: new Map(), differs: new Map() };
  const builds: OverframeListed[] = rows.map((b) => {
    const was = before.get(key(b.item, b.category));
    const cat = fromCatalog(b);
    let unique: string | null = null;
    if (was && was.size === 1) {
      unique = [...was][0];
      report.carried++;
      if (cat && cat.unique !== unique) report.differs.set(label(b.item, b.category), { kept: unique, catalog: cat.unique });
    } else {
      if (was && was.size > 1) report.clashes.set(label(b.item, b.category), [...was].sort());
      if (cat) {
        unique = cat.unique;
        report.fromCatalog++;
      }
    }
    if (unique) report.matched++;
    else {
      const n = catalogCount(b);
      const k = `${label(b.item, b.category).slice(0, -1)}${n > 1 ? `, ${n} in the catalog` : ""})`;
      report.unmatched.set(k, (report.unmatched.get(k) ?? 0) + 1);
    }
    const { category, ...rest } = b;
    return { ...rest, category, ...(unique ? { uniqueName: unique } : {}) };
  });
  builds.sort((a, b) => b.score - a.score || a.id - b.id);
  return { builds, report };
}

function main(argv: string[]): void {
  const args = [...argv];
  let previousPath: string | undefined;
  const at = args.indexOf("--previous");
  if (at >= 0) {
    previousPath = args[at + 1];
    args.splice(at, 2);
  }
  const [collectedPath, catalogPath, when] = args;
  if (!collectedPath || !catalogPath || (at >= 0 && !previousPath)) {
    console.error("usage: tsx scripts/overframe-popular.ts <collected.json> <catalog.json> [collected ISO date] [--previous <popular.json>]");
    process.exit(2);
  }
  const raw = JSON.parse(readFileSync(collectedPath, "utf8")) as OverframeRow[];
  const catJson = JSON.parse(readFileSync(catalogPath, "utf8")) as { catalog: CatalogItem[] } | CatalogItem[];
  const catalog = Array.isArray(catJson) ? catJson : catJson.catalog;
  const previous = previousPath ? (JSON.parse(readFileSync(previousPath, "utf8")) as OverframeFile).builds : [];

  const { builds, report } = matchOverframeRows(raw, catalog, previous);
  const out: OverframeFile = {
    collected: when ?? new Date().toISOString(),
    source: OVERFRAME_SOURCE,
    permission: OVERFRAME_PERMISSION,
    categories: [...OVERFRAME_CATEGORIES],
    builds,
  };
  const target = "public/data/overframe/popular.json";
  mkdirSync(dirname(target), { recursive: true });
  // One build per line, so a refresh reads as a diff.
  const { builds: list, ...head } = out;
  const lines = JSON.stringify(head).replace(/}$/, ',"builds":[\n') + list.map((b) => JSON.stringify(b)).join(",\n") + "\n]}\n";
  writeFileSync(target, lines);
  const pct = (n: number) => ((n / builds.length) * 100).toFixed(1);
  console.log(`${builds.length} builds, ${report.matched} matched to a catalog path (${pct(report.matched)}%): ${report.carried} carried from the previous list, ${report.fromCatalog} from the catalog`);
  if (report.clashes.size) console.log("Not carried over (the previous list gave two paths):\n" + [...report.clashes].map(([k, v]) => `  ${k}: ${v.join(", ")}`).join("\n"));
  if (report.differs.size) console.log("Carried over where the catalog gives another path (carried one kept):\n" + [...report.differs].map(([k, v]) => `  ${k}: ${v.kept} (catalog: ${v.catalog})`).join("\n"));
  if (report.unmatched.size) console.log("Unmatched items:\n" + [...report.unmatched.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, n]) => `  ${k} ×${n}`).join("\n"));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
