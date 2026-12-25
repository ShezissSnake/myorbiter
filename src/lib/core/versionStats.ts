// What one version of a weapon, frame or companion is lower in than another (the Opticor Vandal's
// damage beside the Opticor's), by the stats the item's page shows and rounded as it rounds them,
// so nothing is named that the two pages don't show. Damage counts every pellet of a shot.
import type { CatalogItem } from "./types";

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
const num = (v: number) => v.toLocaleString("en");

interface Stat {
  of: (c: CatalogItem) => number | undefined;
  /** Decimals shown. */
  d: number;
  say: (c: CatalogItem) => string;
  show?: (v: number) => string;
  /** Less is better (a reload). */
  less?: true;
}

const percent = (v: number | undefined) => (v == null ? undefined : v * 100);
const melee = (c: CatalogItem) => /Melee$/.test(c.productCategory ?? "");
const STATS: Stat[] = [
  { of: (c) => (c.totalDamage == null ? undefined : c.totalDamage * (c.multishot ?? 1)), d: 1, say: (c) => (melee(c) ? "lower damage" : "lower damage a shot") },
  { of: (c) => percent(c.criticalChance), d: 1, say: () => "a lower critical chance", show: (v) => `${v}%` },
  { of: (c) => c.criticalMultiplier, d: 1, say: () => "a lower critical multiplier", show: (v) => `×${v}` },
  { of: (c) => percent(c.procChance), d: 1, say: () => "a lower status chance", show: (v) => `${v}%` },
  { of: (c) => c.fireRate, d: 2, say: (c) => (melee(c) ? "a lower attack speed" : "a lower fire rate") },
  { of: (c) => c.magazineSize, d: 0, say: () => "a smaller magazine" },
  { of: (c) => c.reloadTime, d: 1, say: () => "a slower reload", show: (v) => `${v} s`, less: true },
  { of: (c) => c.multishot, d: 1, say: () => "lower multishot" },
  { of: (c) => c.range, d: 1, say: () => "a shorter range", show: (v) => `${v} m` },
  { of: (c) => c.health, d: 0, say: () => "lower health" },
  { of: (c) => c.shield, d: 0, say: () => "a lower shield" },
  { of: (c) => c.armor, d: 0, say: () => "lower armor" },
  { of: (c) => c.power, d: 0, say: () => "less energy" },
  { of: (c) => c.sprintSpeed, d: 2, say: () => "a lower sprint speed" },
];

/**
 * What `better` is lower in than `plain`, each with both figures ("lower damage a shot (400, not
 * 1,000)"), a different trigger included; [] when nothing is. Null when they can't be compared: one
 * of them isn't in the item data, no stat is known, or a stat is known for one of them only.
 */
export function lowerIn(plain: CatalogItem | undefined, better: CatalogItem | undefined): string[] | null {
  if (!plain || !better) return null;
  const out: string[] = [];
  let compared = 0;
  for (const s of STATS) {
    const [a, b] = [s.of(plain), s.of(better)];
    if (a == null && b == null) continue;
    if (a == null || b == null) return null;
    compared++;
    const [was, is] = [round(a, s.d), round(b, s.d)];
    const show = s.show ?? num;
    if (s.less ? is > was : is < was) out.push(`${s.say(better)} (${show(is)}, not ${show(was)})`);
  }
  if (!compared || !plain.trigger !== !better.trigger) return null;
  if (plain.trigger && plain.trigger !== better.trigger) out.push(`a different trigger (${better.trigger}, not ${plain.trigger})`);
  return out;
}
