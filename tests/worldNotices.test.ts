import { test } from "node:test";
import assert from "node:assert/strict";
import { buildModel } from "../src/lib/core/model";
import { baroNotice, varziaNotice } from "../src/lib/core/worldNotices";
import type { Bundle, CatalogItem, InventoryRow } from "../src/lib/core/types";

const catalog = [{ uniqueName: "/Lotus/Weapons/Tenno/Melee/Galatine", name: "Galatine", category: "Melee", masterable: true, bpCost: 25000, components: [] } as unknown as CatalogItem];
const baro = { activation: "2026-01-01T00:00:00Z", expiry: "2026-01-03T00:00:00Z", location: "Strata Relay (Earth)", inventory: [{ uniqueName: "/Lotus/StoreItems/Weapons/Tenno/Melee/Galatine", item: "Galatine", ducats: 300, credits: 1 }] };
const live = { fissures: null, resurgence: null, resurgenceExpiry: null, baro };
const model = (observed: number | null, inventory: InventoryRow[] = []) =>
  buildModel({ observed_at: observed, inventory, catalog, relics: [], prices: { prices: {}, max_rank_prices: {} } } as unknown as Bundle, live as never);
const now = Date.parse("2026-01-02T00:00:00Z");
const spend = () => {
  const keys: string[] = [];
  return { keys, firstTime: (k: string) => (keys.includes(k) ? false : (keys.push(k), true)) };
};

test("Baro's notice waits for the first inventory read and keeps the visit's key until then", () => {
  const k = spend();
  assert.equal(baroNotice(model(null), baro as never, false, k.firstTime, now), null, "nothing held yet: everything would read as new");
  assert.deepEqual(k.keys, [], "the visit's key isn't spent");
  const n = baroNotice(model(1_700_000_000, [{ item_id: "x", name: "Other", category: "Primary", quantity: 1, mastered: false, image_name: null, rank: null, max_rank: null }]), baro as never, false, k.firstTime, now);
  assert.match(n!.title, /1 new to you/);
  assert.equal(k.keys.length, 1);
  assert.equal(baroNotice(model(1_700_000_000, [{ item_id: "x", name: "Other", category: "Primary", quantity: 1, mastered: false, image_name: null, rank: null, max_rank: null }]), baro as never, false, k.firstTime, now), null, "once per visit");
});

test("on a console Baro's arrival is told without an inventory", () => {
  const k = spend();
  assert.match(baroNotice(model(null), baro as never, true, k.firstTime, now)!.title, /Baro is at Strata Relay/);
  const there = { ...baro, location: "New place" };
  assert.match(baroNotice(model(null), there as never, true, spend().firstTime, now)!.title, /^Baro is at a new place$/, "a place without a name yet");
});

test("Varzia's notice spends no key before the first inventory read", () => {
  const k = spend();
  assert.equal(varziaNotice(model(null), "2026-01-10T00:00:00Z", k.firstTime, now), null);
  assert.deepEqual(k.keys, []);
});
