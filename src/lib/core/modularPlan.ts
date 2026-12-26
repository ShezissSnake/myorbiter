// The Modular planner: one modular item planned from its parts. The player picks a family and a
// part for each role; this says what the combination's numbers are (recipes.ts, the same functions
// Builds' Recipes card uses), where each part stands (built, being built, a blueprint in hand, or
// still to get, and where it's got), what the parts still to build take from the foundry recipes
// less what's held (the way buildPlan.ts totals an ordinary item), and what of the family is built
// already. Nothing is guessed: a part whose recipe isn't in the data is named as such, and what an
// unread inventory or gear read can't tell is said in words (unknowns).
import type { Model } from "./model";
import { capturedCount, heldCount } from "./model";
import { familyOf, FAMILIES, GILDED, type Family } from "./modular";
import { nameOf, type ResourceNeed } from "./buildPlan";
import { noInventoryRead } from "./listGuard";
import { FAMILY_ROLES, partChoices, partNameOf, recipeItems, recipesFor, type KitgunSlot, type PartRole, type RecipeFamily, type Stat } from "./recipes";

export type PlanFamily = RecipeFamily | "kdrive";

export interface PlanFamilyInfo {
  id: PlanFamily;
  label: string;
  /** What one is called: "kitgun", "MOA". */
  build: string;
}

/** The families, in the order the page offers them. K-Drives have no part data (only their boards). */
export const PLAN_FAMILIES: PlanFamilyInfo[] = [
  { id: "kitgun", label: "Kitgun", build: "kitgun" },
  { id: "zaw", label: "Zaw", build: "zaw" },
  { id: "amp", label: "Amp", build: "amp" },
  { id: "moa", label: "MOA", build: "MOA" },
  { id: "hound", label: "Hound", build: "hound" },
  { id: "predasite", label: "Predasite", build: "Predasite" },
  { id: "vulpaphyla", label: "Vulpaphyla", build: "Vulpaphyla" },
  { id: "kdrive", label: "K-Drive", build: "K-Drive" },
];

export const ROLE_LABEL: Record<PartRole, string> = {
  chamber: "Chamber", grip: "Grip", loader: "Loader", strike: "Strike", link: "Link", prism: "Prism", scaffold: "Scaffold", brace: "Brace",
  model: "Model", core: "Core", gyro: "Gyro", bracket: "Bracket", stabilizer: "Stabilizer", subspecies: "Subspecies", mutagen: "Mutagen", antigen: "Antigen",
};

/** What the player picked: a family, a part for each role, and a kitgun's slot. */
export interface ModularPick {
  family: PlanFamily;
  slot?: KitgunSlot;
  parts: Partial<Record<PartRole, string>>;
}

/** Whether a game path is of this planner family (modular.ts knows the identifying parts' paths). */
function inFamily(family: PlanFamily, unique: string): boolean {
  const f = familyOf(unique);
  if (!f) return false;
  if (family === "predasite") return f.id === "creature" && /PredatorKubrow/.test(unique);
  if (family === "vulpaphyla") return f.id === "creature" && /InfestedCatbrow/.test(unique);
  return f.id === family;
}

/** modular.ts's family for a planner family: where it's put together and gilded. */
function familyInfo(family: PlanFamily): Family | null {
  const id = family === "predasite" || family === "vulpaphyla" ? "creature" : family;
  return FAMILIES.find((f) => f.id === id) ?? null;
}

/** The parts each role can take (recipes.ts's tables); empty for K-Drives and when the tables didn't load. */
export function choicesFor(family: PlanFamily, slot: KitgunSlot = "secondary"): { role: PartRole; label: string; names: string[] }[] {
  if (family === "kdrive") return [];
  const c = partChoices(family, slot);
  return FAMILY_ROLES[family].filter((r) => c[r]?.length).map((r) => ({ role: r, label: ROLE_LABEL[r], names: c[r]! }));
}

/** The identifying part's path for a pick ("Catchmoon" → the chamber), or null. */
function identifyingUnique(pick: ModularPick): string | null {
  if (pick.family === "kdrive") return null;
  const role = FAMILY_ROLES[pick.family][0];
  const key = pick.parts[role];
  return recipeItems().find((i) => i.family === pick.family && i.key === key)?.unique ?? null;
}

/**
 * A full pick for a family: the identifying part given (or the first), and for the other roles
 * the first combination in MyOrbiter's ranking (recipesFor's default goal). Null when the tables
 * didn't load, or for K-Drives.
 */
export function defaultPick(family: PlanFamily, identifying: string | null = null, slot: KitgunSlot = "secondary"): ModularPick | null {
  if (family === "kdrive") return null;
  const items = recipeItems().filter((i) => i.family === family);
  const item = items.find((i) => i.key === identifying || i.unique === identifying || i.name === identifying) ?? items[0];
  if (!item) return null;
  const r = recipesFor(item.unique, null, null, family === "kitgun" ? { slot } : {});
  const top = r?.combos[0];
  if (!top) return null;
  const parts: Partial<Record<PartRole, string>> = {};
  for (const p of top.parts) parts[p.role] = p.name;
  return { family, ...(family === "kitgun" ? { slot } : {}), parts };
}

/** The pick a planner family's identifying part path opens to (from the search or an item's details). */
export function pickForItem(unique: string): ModularPick | null {
  const item = recipeItems().find((i) => i.unique === unique);
  return item ? defaultPick(item.family, item.key) : null;
}

export type PartState = "built" | "building" | "blueprint" | "missing" | "caught" | "unknown";

export const STATE_LABEL: Record<PartState, string> = {
  built: "Built",
  building: "Being built",
  blueprint: "Blueprint in hand",
  missing: "To get",
  caught: "Caught",
  unknown: "Not known",
};

export interface PlannedPart {
  role: PartRole;
  label: string;
  name: string;
  /** The part's path; null for a Predasite's or Vulpaphyla's subspecies (caught, not built). */
  unique: string | null;
  blueprint: string | null;
  state: PartState;
  /** Built copies of the part held loose (not yet put together). */
  held: number;
  building: number;
  blueprints: number;
  /** Where it's got (recipes.ts's research). */
  where: string;
  /**
   * Its foundry recipe: "listed" when its resources are counted, "absent" when the recipe data
   * doesn't have it, "unread" before the recipes are read, "none" when nothing is left to build.
   */
  recipe: "listed" | "absent" | "unread" | "none";
  identifying: boolean;
}

export interface ModularPlan {
  family: RecipeFamily;
  /** The identifying part's name: "Catchmoon", "Raplak Prism". */
  item: string;
  /** "Catchmoon · Gibber · Killstream". */
  name: string;
  slot?: KitgunSlot;
  /** The combination's numbers, as recipes.ts works them out; null when the tables have none for it. */
  stats: Stat[] | null;
  /** What the numbers leave out (recipes.ts's gaps for the family). */
  gaps: string[];
  parts: PlannedPart[];
  /** Every resource the parts still to build take, totalled, with what's held. */
  resources: ResourceNeed[];
  short: ResourceNeed[];
  /** Credits for the parts' builds, from their recipes. */
  credits: number;
  /** Parts counted from the item list's components, which carry no credits: the credits leave them out. */
  creditsLeftOut: string[];
  /** Parts whose recipe the data doesn't have: their resources aren't counted. */
  noRecipe: string[];
  /** Where it's put together and gilded, in words (modular.ts). */
  assemble: string | null;
  gild: string | null;
  /** A copy of exactly this combination is built already, in this slot (needs a gear read). */
  built: boolean;
  /** A copy of these parts is built whose slot the gear read leaves out: built, but in which slot isn't known. */
  builtSlotUnknown: boolean;
  /** An inventory read came in: what's held, and so what's still to get, is known. */
  read: boolean;
}

/** A recipe from the foundry recipes, or else the catalog's own components for it (identifying parts carry theirs). */
function recipeOf(m: Model, unique: string): { c: number; i: [string, number][]; noCredits?: true } | null {
  const r = m.recipes?.recipes[unique];
  if (r) return r;
  const item = m.catalogByUnique.get(unique);
  if (item?.components?.length) return { c: 0, i: item.components.map((c) => [c.uniqueName, c.itemCount ?? 1] as [string, number]), noCredits: true };
  return null;
}

/** A blueprint among a part's ingredients: its own, or any modular part's (the demo's tables list it). */
const isOwnBlueprint = (path: string, p: { blueprint: string | null; unique: string | null }) =>
  path === p.blueprint || (p.unique != null && path === `${p.unique}Blueprint`) || (/Blueprint$/.test(path) && partNameOf(path) != null);

/**
 * The plan for a pick: its numbers, each part's state and where it's got, the resources still to
 * get for the parts not built, and whether this exact combination is built. Null for K-Drives,
 * when the tables didn't load, or for a pick that isn't a combination the tables have.
 */
export function planModular(m: Model, pick: ModularPick): ModularPlan | null {
  if (pick.family === "kdrive") return null;
  const unique = identifyingUnique(pick);
  if (!unique) return null;
  const slot = pick.family === "kitgun" ? (pick.slot ?? "secondary") : undefined;
  const r = recipesFor(unique, null, null, slot ? { slot } : {});
  if (!r) return null;
  const names = FAMILY_ROLES[pick.family].map((role) => pick.parts[role] ?? "");
  const key = `${slot ? `${slot}:` : ""}${names.join("/")}`;
  const combo = r.combos.find((c) => c.key === key);
  if (!combo) return null;
  const read = !noInventoryRead(m);

  const totals = new Map<string, ResourceNeed>();
  let credits = 0;
  const creditsLeftOut: string[] = [];
  const noRecipe: string[] = [];
  const parts: PlannedPart[] = combo.parts.map((p) => {
    const base = { role: p.role, label: ROLE_LABEL[p.role], name: p.name, unique: p.unique, blueprint: p.blueprint, where: p.where, identifying: p.identifying };
    // A subspecies is caught in the Cambion Drift, never built.
    if (!p.unique) {
      const caught = read ? capturedCount(m, r.item) : 0;
      return { ...base, state: read ? (caught > 0 ? "caught" : "missing") : "unknown", held: caught, building: 0, blueprints: 0, recipe: "none" } satisfies PlannedPart;
    }
    const held = read ? heldCount(m, p.unique) : 0;
    const building = read ? Math.max(m.building(p.unique), p.blueprint ? m.inFoundry(p.blueprint) : 0) : 0;
    const blueprints = read && p.blueprint ? heldCount(m, p.blueprint) : 0;
    const state: PartState = !read ? "unknown" : held > 0 ? "built" : building > 0 ? "building" : blueprints > 0 ? "blueprint" : "missing";
    let recipe: PlannedPart["recipe"] = "none";
    if (state === "blueprint" || state === "missing" || state === "unknown") {
      const rec = recipeOf(m, p.unique);
      if (!rec) {
        recipe = m.recipes ? "absent" : "unread";
        noRecipe.push(p.name);
      } else {
        recipe = "listed";
        credits += rec.c;
        if (rec.noCredits) creditsLeftOut.push(p.name);
        for (const [path, count] of rec.i) {
          if (isOwnBlueprint(path, p)) continue;
          let t = totals.get(path);
          if (!t) {
            const n = nameOf(m, m.recipes, path);
            t = { path, name: n.name, image: n.image, need: 0, have: read ? m.owned(path) : 0, kind: n.kind, for: [] };
            totals.set(path, t);
          }
          t.need += count;
          if (!t.for.includes(p.name)) t.for.push(p.name);
        }
      }
    }
    return { ...base, state, held, building, blueprints, recipe } satisfies PlannedPart;
  });
  const resources = [...totals.values()].sort((a, b) => Number(b.need > b.have) - Number(a.need > a.have) || a.name.localeCompare(b.name));
  const f = familyInfo(pick.family);
  const gear = m.gear ?? [];
  const need = combo.parts.map((p) => p.unique).filter((u): u is string => !!u);
  const section = slot === "primary" ? "LongGuns" : slot === "secondary" ? "Pistols" : null;
  // A kitgun counts as built only in the slot its copy names; a copy the gear read gives no slot
  // for is built, but in which slot isn't known, so it counts for neither and is said as such.
  const copiesOf = gear.filter((g) => Array.isArray(g.m) && g.m.length > 0 && need.every((u) => g.m!.includes(u)));
  const built = copiesOf.some((g) => !section || g.s === section);
  const builtSlotUnknown = !built && section != null && copiesOf.some((g) => !g.s);
  return {
    family: pick.family,
    item: r.item,
    name: combo.name,
    ...(slot ? { slot } : {}),
    stats: combo.stats.length ? combo.stats : null,
    gaps: r.gaps,
    parts,
    resources,
    short: resources.filter((x) => x.have < x.need),
    credits,
    creditsLeftOut,
    noRecipe,
    assemble: f?.assemble ?? null,
    gild: f?.gild ?? null,
    built,
    builtSlotUnknown,
    read,
  };
}

/** One figure of the page's band: null when it isn't known (drawn as "?"), with the line under it. */
export interface BandFigure {
  value: number | null;
  note: string;
}

/**
 * The band over the page: the parts still to build or get, the resources short, and the copies of
 * the family built. Without an inventory read the first two aren't known, and without a gear read
 * the third isn't: each says so rather than counting 0.
 */
export function bandOf(plan: ModularPlan | null, have: FamilyHoldings): { parts: BandFigure; short: BandFigure; built: BandFigure } {
  const unread = "Not known without an inventory read";
  const parts: BandFigure = !plan
    ? { value: 0, note: "Pick a combination" }
    : !plan.read
      ? { value: null, note: `${unread}: ${plan.parts.length} parts in ${plan.name}` }
      : { value: plan.parts.filter((p) => p.state === "missing" || p.state === "blueprint").length, note: `Of ${plan.parts.length} in ${plan.name}` };
  const short: BandFigure = !plan
    ? { value: 0, note: "Nothing picked" }
    : !plan.read
      ? { value: null, note: `${unread}: the ${plan.resources.length} the parts take are listed below` }
      : { value: plan.short.length, note: `Of ${plan.resources.length} the parts still to build take` };
  const built: BandFigure = have.gearKnown ? { value: have.copies.length, note: "From TennoScope's read of your gear" } : { value: null, note: have.oddBuild ? "Not known: the parts of one of your builds couldn't be read" : "Not known without a gear read" };
  return { parts, short, built };
}

/** What the search (Ctrl+K) offers for Modular: each part an item goes by, opening the page planned from it. */
export function modularSearchHits(): { key: string; name: string; kind: string; want: { item: string } }[] {
  return recipeItems().map((i) => ({ key: `modular|${i.unique}`, name: i.name, kind: "Plan it on Modular", want: { item: i.unique } }));
}

export interface BuiltCopy {
  /** Its parts by name, in the order the game lists them: "Catchmoon · Gibber · Killstream". */
  name: string;
  /** Where it sits: "Primary", "Secondary", or none. */
  slot: string | null;
  gilded: boolean;
}

export interface FamilyHoldings {
  /** Copies built (from a gear read); empty when there was none. */
  copies: BuiltCopy[];
  /** Identifying parts held loose (built, not yet put together), and caught creatures. */
  loose: { name: string; count: number }[];
  /** Identifying parts mastered. */
  mastered: string[];
  /** Whether the copies are known: a gear read came in. */
  gearKnown: boolean;
  /** Why not, when the gear was read: a build in it whose parts MyOrbiter couldn't read. */
  oddBuild: boolean;
  inventoryRead: boolean;
}

const SLOT_NAME: Record<string, string> = { LongGuns: "Primary", Pistols: "Secondary", Melee: "Melee", OperatorAmps: "Amp", MoaPets: "Companion", KubrowPets: "Companion", SpecialItems: "Companion", Hoverboards: "K-Drive" };

/** What the player has of a family already: built copies, loose identifying parts, and what's mastered. */
export function familyHoldings(m: Model, family: PlanFamily): FamilyHoldings {
  const inventoryRead = !noInventoryRead(m);
  const nameOfPart = (u: string) => partNameOf(u) ?? m.catalogByUnique.get(u)?.name ?? m.nameOf(u);
  const copies: BuiltCopy[] = [];
  for (const g of m.gear ?? []) {
    const parts = Array.isArray(g.m) && g.m.length ? g.m : [g.type];
    if (!parts.some((p) => typeof p === "string" && inFamily(family, p))) continue;
    copies.push({ name: parts.map(nameOfPart).join(" · "), slot: g.s ? (SLOT_NAME[g.s] ?? null) : null, gilded: (g.f & GILDED) !== 0 });
  }
  copies.sort((a, b) => a.name.localeCompare(b.name));
  const loose: FamilyHoldings["loose"] = [];
  const mastered: string[] = [];
  const identifying = new Map<string, string>();
  if (family === "kdrive") {
    for (const item of m.catalogByUnique.values()) if (inFamily("kdrive", item.uniqueName)) identifying.set(item.uniqueName, item.name);
  } else {
    for (const i of recipeItems()) if (i.family === family) identifying.set(i.unique, i.name);
  }
  for (const [u, name] of identifying) {
    if (m.isMastered(u)) mastered.push(name);
    if (!inventoryRead) continue;
    const n = family === "predasite" || family === "vulpaphyla" ? capturedCount(m, name) : familyOf(u)?.assemble != null ? heldCount(m, u) : 0;
    if (n > 0) loose.push({ name, count: n });
  }
  loose.sort((a, b) => a.name.localeCompare(b.name));
  mastered.sort();
  return { copies, loose, mastered, gearKnown: m.buildsKnown, oddBuild: m.gear != null && !m.buildsKnown, inventoryRead };
}

/** What the page can't know, each in a sentence: no inventory read, no gear read, recipes not read. */
export function unknowns(m: Model, family: PlanFamily): string[] {
  const f = PLAN_FAMILIES.find((x) => x.id === family)!;
  const out: string[] = [];
  if (noInventoryRead(m)) out.push("No inventory read yet: which parts you hold, built or as blueprints, isn't known, nor the resources you have. Every part shows as not known, and the totals are what the whole build takes.");
  if (!m.buildsKnown) out.push(`The ${f.build}s you've built aren't ${m.gear ? "all known: the parts of one of your builds couldn't be read" : "known: that takes TennoScope's read of your gear"}. A part counted as built is one held loose, not yet put together.`);
  if (!m.recipes) out.push("The foundry recipes aren't read yet, so only the parts the item list carries a recipe for are counted.");
  return out;
}
