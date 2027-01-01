// What the worldstate offers that you'd want: alerts that reward something you haven't mastered
// (or a blueprint or part toward it), alerts with rare rewards, and the summaries the mastery
// notifications send for Baro, Varzia and the Duviri Circuit. Invasions have their own file
// (invasions.ts): their rewards are nearly always weapon parts.
import { masteryPoints } from "./acquire";
import { isResource, partState } from "./collection";
import { normaliseStoreUnique, type Model } from "./model";
import { blueprintOf } from "./partPaths";
import type { CatalogItem, Component } from "./types";

export interface AlertReward {
  uniqueName?: string;
  type: string;
  count?: number;
}
export interface WorldAlert {
  id: string;
  activation?: string;
  expiry: string;
  tag?: string;
  mission: {
    node: string;
    type: string;
    faction?: string;
    description?: string;
    reward?: { items?: string[]; countedItems?: AlertReward[]; credits?: number } | null;
  };
}

/** A reward that helps toward mastery: the item itself, or one of its blueprints or parts. */
export interface MasteryHelp {
  /** The masterable item it's for. */
  item: string;
  unique: string;
  points: number;
  /** The reward is the item itself, ready to use. */
  whole: boolean;
  /** Parts: how many you hold and how many building it takes. */
  have: number;
  needed: number;
}

/** What a path or a name stands for: the item itself (`part` null), or one of its blueprints and parts. */
interface Entry {
  item: CatalogItem;
  part: Component | null;
}
interface Index {
  byUnique: Map<string, Entry>;
  byName: Map<string, Entry>;
  /** Blueprint paths worked out from a part's own: null where more than one item lists the part. */
  byBlueprint: Map<string, Entry | null>;
}
const indexes = new WeakMap<Model, Index>();

/**
 * Every masterable item and each of its blueprints and parts, by path and by name. The catalog
 * lists a part as it is built ("Chassis"), while a bounty or an alert pays the blueprint it is
 * built from ("… Chassis Blueprint"): each part goes by that name and path too, unless the catalog
 * gives them to something itself. Two items can list one part: the blueprint path worked out from it
 * then stands for neither.
 */
function indexOf(m: Model): Index {
  const had = indexes.get(m);
  if (had) return had;
  const byUnique: Index["byUnique"] = new Map();
  const byName: Index["byName"] = new Map();
  const byBlueprint: Index["byBlueprint"] = new Map();
  const blueprints: { name: string; path: string; entry: Entry }[] = [];
  for (const item of m.catalogByUnique.values()) {
    if (!item.masterable) continue;
    byUnique.set(item.uniqueName, { item, part: null });
    if (!byName.has(item.name)) byName.set(item.name, { item, part: null });
    for (const c of item.components ?? []) {
      // Resources (Orokin Cell, Neurodes…) are components too, of many things: not a part of this one.
      // A Necramech's parts lie among the resources, and are parts.
      if (!/\/Recipes\/|\/Resources\/Mechs\/|Blueprint|Component/.test(c.uniqueName) && c.name !== "Blueprint") continue;
      const entry: Entry = { item, part: c };
      if (!byUnique.has(c.uniqueName)) byUnique.set(c.uniqueName, entry);
      // A Necramech's parts come named whole already ("Bonewidow Capsule").
      const full = c.name.startsWith(`${item.name} `) ? c.name : `${item.name} ${c.name}`;
      if (!byName.has(full)) byName.set(full, entry);
      if (!isResource(c) && !/Blueprint$/.test(c.name)) blueprints.push({ name: `${full} Blueprint`, path: blueprintOf(c.uniqueName), entry });
    }
  }
  for (const b of blueprints) {
    if (!byName.has(b.name)) byName.set(b.name, b.entry);
    byBlueprint.set(b.path, byBlueprint.has(b.path) && byBlueprint.get(b.path)?.item !== b.entry.item ? null : b.entry);
  }
  const index = { byUnique, byName, byBlueprint };
  indexes.set(m, index);
  return index;
}

/**
 * What a reward does for your mastery, if anything: null when it isn't masterable or part of
 * something masterable, or you've mastered (or own) that already, or you hold enough of the part
 * (built, as a blueprint and in the Foundry together, as the Foundry page counts it).
 */
export function masteryHelp(m: Model, reward: { uniqueName?: string | null; name: string }): MasteryHelp | null {
  const ix = indexOf(m);
  const path = reward.uniqueName ? normaliseStoreUnique(reward.uniqueName) : null;
  // A path worked out from a part's comes last: the reward's name says which item it is for.
  const hit = (path ? (ix.byUnique.get(path) ?? ix.byUnique.get(reward.uniqueName!)) : undefined) ?? ix.byName.get(reward.name.replace(/\s+/g, " ").trim()) ?? (path ? ix.byBlueprint.get(path) : undefined);
  if (!hit) return null;
  const { item, part } = hit;
  const needed = part?.itemCount ?? 1;
  if (m.isMastered(item.uniqueName) || m.owned(item.uniqueName) > 0) return null;
  let have = 0;
  if (part) {
    const at = path ?? reward.uniqueName ?? "";
    const state = partState(m, item, part);
    // A row kept under a path of its own still counts, by the reward's path or name.
    const listed = (m.inventoryByBase.get(at) ?? []).reduce((n, r) => n + r.quantity, 0) || (m.inventoryByName.get(reward.name) ?? []).reduce((n, r) => n + r.quantity, 0);
    have = Math.max(state.have + state.building, listed);
    if (have >= needed) return null;
  }
  return { item: item.name, unique: item.uniqueName, points: masteryPoints(item), whole: !part, have, needed };
}

/** Rewards worth an alert of their own: what you'd otherwise buy with platinum or grind for. */
export const RARE_REWARD = /\b(Orokin (Catalyst|Reactor)|(Umbra |Aura |Stance )?Forma|Exilus (Weapon )?Adapter|Nitain Extract|Kavat Genetic Code|Kubrow Egg)\b/i;

export interface AlertNeed {
  /** Alert id and reward: what a notification is sent once for. */
  key: string;
  node: string;
  mission: string;
  faction: string;
  reward: string;
  /** The reward itself, without the count: its path (when the world state gives one) and name. */
  item: { uniqueName?: string; name: string };
  expiry: string;
  /** For mastery: what it's toward. Null for a rare reward. */
  help: MasteryHelp | null;
}

/** An alert's rewards, each once: `items` may name a counted reward again (as events.ts finds), and that copy is left out. */
const rewardsOf = (a: WorldAlert): { uniqueName?: string; name: string; count: number }[] => {
  const counted = (a.mission.reward?.countedItems ?? []).filter((r) => typeof r?.type === "string").map((r) => ({ uniqueName: r.uniqueName, name: r.type, count: r.count ?? 1 }));
  const named = new Set(counted.map((r) => r.name));
  const items = [...new Set((a.mission.reward?.items ?? []).filter((x): x is string => typeof x === "string" && !named.has(x)))];
  return [...counted, ...items.map((name) => ({ name, count: 1 }))];
};

/**
 * Running alerts with a reward you'd want. `mastery`: toward something you haven't mastered (needs
 * your inventory). `rare`: catalysts, reactors, Forma and the like (works without one).
 */
export function alertNeeds(m: Model | null, alerts: WorldAlert[] | null | undefined, now = Date.now()): { mastery: AlertNeed[]; rare: AlertNeed[] } {
  const mastery: AlertNeed[] = [];
  const rare: AlertNeed[] = [];
  for (const a of alerts ?? []) {
    if (!a?.mission || Date.parse(a.expiry) <= now) continue;
    for (const r of rewardsOf(a)) {
      const base = { key: `${a.id}|${r.uniqueName ?? r.name}`, node: a.mission.node, mission: a.mission.type, faction: a.mission.faction ?? "", reward: r.count > 1 ? `${r.count} × ${r.name}` : r.name, item: { uniqueName: r.uniqueName, name: r.name }, expiry: a.expiry };
      const help = m ? masteryHelp(m, r) : null;
      if (help) mastery.push({ ...base, help });
      else if (RARE_REWARD.test(r.name)) rare.push({ ...base, help: null });
    }
  }
  return { mastery, rare };
}

/** "Lanka Blueprint (toward Lanka, 3,000 mastery)". */
export function describeHelp(reward: string, h: MasteryHelp): string {
  const pts = `${h.points.toLocaleString("en")} mastery`;
  if (h.whole) return `${reward} (${pts})`;
  return `${reward}, toward ${h.item} (${pts}${h.needed > 1 ? `; you have ${h.have} of ${h.needed}` : ""})`;
}
