// The Forma figure drawn for a copy of the player's gear.
import type { Model } from "../model";
import { onYourCopy } from "./missing";

/** The Forma on your copy of an item; null when no copy was read, or it shows none and that isn't known: neither is the same as none. */
export function formaOn(m: Pick<Model, "gear" | "gearOld">, path: string): number | null {
  const on = onYourCopy(m, path);
  return on.copy ? on.forma : null;
}
