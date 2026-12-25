// What one version of a weapon, frame or companion is lower in than another (the Opticor Vandal's
// damage beside the Opticor's), by the stats the item's page shows and rounded as it rounds them.
// Damage is the item data's, "listed": for some weapons that leaves an explosion out. It is added up
// over every pellet, where the page shows one pellet's and the multishot apart, and says so.
import { adversaryKind, BONUS_SHARE } from "./adversary";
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
 * How the listed damage of `better` falls short of `plain`'s, or null when it doesn't. A Kuva, Tenet
 * or Coda copy has a bonus element on top, which the item data leaves out: its damage is lower only
 * if it still is with the highest one, and between the least and the highest it depends on the copy.
 */
function lowerDamage(plain: CatalogItem, better: CatalogItem): string | null {
  const all = (c: CatalogItem) => c.totalDamage! * (c.multishot ?? 1);
  const [was, is] = [round(all(plain), 1), round(all(better), 1)];
  const bonus = adversaryKind(better.name) != null;
  if (is * (bonus ? 1 + BONUS_SHARE.least : 1) >= was) return null;
  const pellets = [plain, better].some((c) => (c.multishot ?? 1) !== 1) ? ", every pellet counted" : "";
  if (!bonus) return `lower listed damage${pellets} (${num(is)}, not ${num(was)})`;
  return is * (1 + BONUS_SHARE.most) < was
    ? `lower listed damage${pellets} (${num(is)} before its bonus element, not ${num(was)})`
    : `listed damage that may be lower, depending on its bonus element${pellets} (${num(is)} before the bonus, not ${num(was)})`;
}

/**
 * What `better` is lower in than `plain`, each with both figures ("lower listed damage (400, not
 * 1,000)"), a different trigger included; [] when nothing is. Null when they can't be compared: one
 * of them isn't in the item data, no stat is known, or a stat is known for one of them only.
 */
export function lowerIn(plain: CatalogItem | undefined, better: CatalogItem | undefined): string[] | null {
  if (!plain || !better) return null;
  const out: string[] = [];
  let compared = 0;
  if ((plain.totalDamage == null) !== (better.totalDamage == null)) return null;
  if (plain.totalDamage != null) {
    compared++;
    const damage = lowerDamage(plain, better);
    if (damage) out.push(damage);
  }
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
