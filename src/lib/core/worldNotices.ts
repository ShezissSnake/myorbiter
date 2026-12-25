// Baro's and Varzia's notices, what each says and when it is due. Pure, so the guard that
// matters (nothing is told, and no key is spent, before the first inventory read) is tested.
import type { Baro } from "./types";
import { noInventoryRead } from "./listGuard";
import { baroStock, until, varziaNeeds } from "./traders";
import { masteryRows } from "./views";
import type { Model } from "./model";

export interface Notice {
  title: string;
  body: string;
}

const list = (xs: string[], max = 4) => (xs.length > max ? `${xs.slice(0, max).join(", ")} and ${xs.length - max} more` : xs.join(", "));

/**
 * Baro's arrival, once per visit. `firstTime` is asked only when there's something to say: it
 * spends the visit's key. On PC, before TennoScope's first inventory read, nothing is held, so
 * everything he brings would read as new: no notice and no key spent until the read is in.
 */
export function baroNotice(m: Model, b: Baro, onConsole: boolean, firstTime: (key: string) => boolean, now = Date.now()): Notice | null {
  if (now < Date.parse(b.activation) || now > Date.parse(b.expiry)) return null;
  const key = `baro|${b.activation}`;
  // A place with no name yet (fissures.rs, `name_places`), inside a sentence.
  const at = b.location === "New place" ? "a new place" : b.location;
  // A console: nothing to hold his stock against, so just that he's here.
  if (onConsole) {
    if (!firstTime(key)) return null;
    return { title: `Baro is at ${at}`, body: `${b.inventory?.length ? `${b.inventory.length} thing${b.inventory.length === 1 ? "" : "s"} in stock. ` : ""}He leaves in ${until(b.expiry, now)}.` };
  }
  if (!b.inventory?.length || noInventoryRead(m)) return null;
  const need = baroStock(m).filter((x) => x.mark === "mastery" || x.mark === "new");
  if (!need.length || !firstTime(key)) return null;
  const ducats = (m.inventoryByBase.get("/Lotus/Types/Items/MiscItems/PrimeBucks") ?? []).reduce((n, r) => n + r.quantity, 0);
  return { title: `Baro is at ${at}: ${need.length} new to you`, body: `${list(need.map((x) => x.name), 6)}. You hold ${ducats.toLocaleString("en")} ducats; he leaves in ${until(b.expiry, now)}.` };
}

/** Varzia's new rotation with primes you need from it, once per rotation; nothing before the first inventory read (as baroNotice). */
export function varziaNotice(m: Model, expiry: string, firstTime: (key: string) => boolean, now = Date.now()): Notice | null {
  if (noInventoryRead(m)) return null;
  const needs = varziaNeeds(m, masteryRows(m));
  if (!needs.length || !firstTime(`varzia|${expiry}`)) return null;
  const only = needs.filter((v) => v.onlyHere > 0).length;
  return { title: `Varzia: ${needs.length} prime${needs.length === 1 ? "" : "s"} you need`, body: `${list(needs.map((v) => v.name), 6)}${only ? `. ${only} only from her relics right now` : ""}. Rotation ends in ${until(expiry, now)}.` };
}
