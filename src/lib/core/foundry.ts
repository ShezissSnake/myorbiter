// What's in your Foundry and when each build is ready, from TennoScope's read of the inventory.
import { masteryPoints } from "./acquire";
import { baseId, type Model } from "./model";
import { familyOf, partOfBlueprint } from "./modular";
import { isResource } from "./collection";
import { blueprintOf } from "./partPaths";
import { until } from "./traders";

export interface FoundryBuild {
  /** Recipe path, and with readyAt what an alert is sent once for. */
  path: string;
  key: string;
  /** What comes out: the item, or the part a component blueprint makes. */
  name: string;
  readyAt: number;
  ready: boolean;
  /** Mastery it gives once built and levelled, when it's something you haven't mastered. Null for a modular part: the weapon or companion made from it gives that. */
  points: number | null;
  image: string | null;
}

type Product = { name: string; unique: string | null; parent: string };
/**
 * Each blueprint, by path: the item it builds (its own "Blueprint") or the part it makes, wherever
 * the game keeps it (a dojo weapon's is beside the weapon, not under Recipes). Worked
 * out once per catalog: the Foundry list is asked for on every clock tick, by several pages.
 */
const products = new WeakMap<Model["catalogByUnique"], Map<string, Product>>();
function productsOf(m: Model): Map<string, Product> {
  let product = products.get(m.catalogByUnique);
  if (product) return product;
  product = new Map<string, Product>();
  const items = [...m.catalogByUnique.values()];
  for (const item of items) {
    for (const c of item.components ?? []) {
      // A weapon another is built from has a blueprint of its own, below.
      if (c.name === "Blueprint" || isResource(c) || m.catalogByUnique.get(c.uniqueName)?.masterable) continue;
      const part = c.name.replace(/ Blueprint$/, "");
      const made = { name: part.startsWith(`${item.name} `) ? part : `${item.name} ${part}`, unique: null, parent: item.name };
      product.set(c.uniqueName, made);
      product.set(blueprintOf(c.uniqueName), made);
    }
  }
  for (const item of items) for (const c of item.components ?? []) if (c.name === "Blueprint") product.set(c.uniqueName, { name: item.name, unique: item.uniqueName, parent: item.name });
  products.set(m.catalogByUnique, product);
  return product;
}

export function foundryBuilds(m: Model, ready: [string, number][], now = Date.now()): FoundryBuild[] {
  if (!ready.length) return [];
  const product = productsOf(m);
  return ready
    .map(([path, at]) => {
      const recipe = baseId(path);
      const whole = partOfBlueprint(recipe);
      const its = whole ? m.catalogByUnique.get(whole) : undefined;
      const p = product.get(recipe) ?? (its ? { name: its.name, unique: its.uniqueName, parent: its.name } : undefined);
      const name = p?.name ?? m.nameOf(path).replace(/ Blueprint$/, "");
      const item = p?.unique ? m.catalogByUnique.get(p.unique) : undefined;
      const points = item?.masterable && !familyOf(item.uniqueName) && !m.isMastered(item.uniqueName) ? masteryPoints(item) : null;
      return { path, key: `${path}|${at}`, name, readyAt: at, ready: at <= now, points, image: m.imageOf(name) ?? (p ? m.imageOf(p.parent) : null) };
    })
    .sort((a, b) => a.readyAt - b.readyAt);
}

/** When each item being built in the Foundry is ready (its main blueprint), by the item's path. */
export function itemReadyTimes(m: Model, ready: [string, number][]): Map<string, number> {
  const byRecipe = new Map<string, string>();
  for (const item of m.catalogByUnique.values()) {
    for (const c of item.components ?? []) if (c.name === "Blueprint") byRecipe.set(c.uniqueName, item.uniqueName);
  }
  const out = new Map<string, number>();
  for (const [path, at] of ready) {
    const unique = byRecipe.get(baseId(path)) ?? partOfBlueprint(baseId(path));
    if (unique && !(at >= (out.get(unique) ?? Infinity))) out.set(unique, at);
  }
  return out;
}

/**
 * Something you'll level for mastery: in your arsenal ("level"), built and waiting in the Foundry
 * ("claim"), or still building ("building", with when it's ready if TennoScope said).
 */
export type LevelStage = { stage: "level" } | { stage: "claim" } | { stage: "building"; readyAt: number | null };

export function levelStage(m: Model, unique: string, readyAt: Map<string, number>, now = Date.now()): LevelStage {
  const building = m.building(unique);
  if (building <= 0 || m.owned(unique) - building > 0) return { stage: "level" };
  const at = readyAt.get(unique) ?? null;
  return at != null && at <= now ? { stage: "claim" } : { stage: "building", readyAt: at };
}

/** How long a build has left, "" when TennoScope gave no time. */
const left = (s: LevelStage, now: number) => (s.stage === "building" && s.readyAt != null ? until(new Date(s.readyAt).toISOString(), now) : "");

/**
 * What every page says of an item that is in the Foundry and not held: built and waiting to be
 * claimed, building with the time left, or only in the Foundry when TennoScope gave no time. Null
 * for one that isn't there, or that is held as well. `then`: what a sentence adds for afterwards.
 */
export function foundryTag(m: Model, c: { unique: string; step?: string | null; stepTag?: string | null; stepHow?: string | null }, now = Date.now(), then = ""): { stage: "claim" | "building"; label: string; tone: "ok" | ""; title: string; sentence: string } | null {
  const s = levelStage(m, c.unique, new Map([[c.unique, m.finishTimes(c.unique)[0]]].filter((x): x is [string, number] => x[1] != null)), now);
  if (s.stage === "level") return null;
  const wait = left(s, now);
  const end = then ? `, ${then}.` : ".";
  const plain =
    s.stage === "claim" ? { label: "Built · claim it", sentence: `Built and waiting in your Foundry: claim it${end}` }
    : wait ? { label: `Building · ready in ${wait}`, sentence: `Building in your Foundry, ready in ${wait}: claim it once it's done${end}` }
    : { label: "In your Foundry", sentence: `In your Foundry: claim it once it's built${end}` };
  // A modular part is claimed, then put together: its step says both, once it can be claimed.
  const modular = c.step === "claim";
  const label = modular && s.stage === "claim" && c.stepTag ? c.stepTag : plain.label;
  const sentence = (modular && c.stepHow) || plain.sentence;
  return { stage: s.stage, label, tone: s.stage === "claim" ? "ok" : "", title: sentence, sentence };
}

/**
 * The mastery rows you can rank up now: ones that take no getting and that you hold. One still
 * building in the Foundry, or built and waiting to be claimed, is a row to level too (levelStage),
 * but can't be ranked until it is claimed.
 */
export function rankingUp<T extends { unique: string; acq: { difficulty: number } }>(m: Model, open: T[]): T[] {
  return open.filter((r) => r.acq.difficulty === 0 && levelStage(m, r.unique, new Map()).stage === "level");
}
