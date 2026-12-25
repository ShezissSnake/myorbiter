// The Forma figure drawn for a copy of the player's gear.
import type { GearCopy } from "../notNeeded";

/** The Forma on a copy; null when no copy was read, which is not the same as none. */
export function formaOn(copy: GearCopy | null): number | null {
  return copy ? (copy.p ?? 0) : null;
}
