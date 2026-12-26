import { test } from "node:test";
import assert from "node:assert/strict";
import { chosenFissures, missionTypes } from "../src/lib/core/board";
import { cycleTimers, matchedFissures, missionName, nextDailyUtc, normalizeRule, planetChoices, planetName, planetOf, resetTimers, ruleLabel, ruleMatches, sameRule, tidyRule, type FissureRule } from "../src/lib/core/timers";
import type { Fissure, Live } from "../src/lib/core/types";

const NOW = Date.parse("2026-10-21T12:00:00Z"); // a Wednesday
const fissure = (x: Partial<Fissure>): Fissure => ({ id: "f", node: "Io (Jupiter)", missionType: "Disruption", enemy: "Corpus", tier: "Neo", tierNum: 3, isStorm: false, isHard: false, expiry: "2026-10-21T13:00:00Z", ...x });
const rule = (x: Partial<FissureRule>): FissureRule => ({ id: "r", kinds: [], tiers: [], missions: [], planets: [], ...x });

test("fissure rules match on era, mission, planet and kind, any of the ones ticked", () => {
  const f = fissure({});
  assert.equal(planetOf(f.node), "Jupiter");
  assert.ok(ruleMatches(rule({ missions: ["Disruption"] }), f));
  assert.ok(ruleMatches(rule({ tiers: ["Neo"], planets: ["Jupiter"], kinds: ["normal"] }), f));
  assert.ok(!ruleMatches(rule({ kinds: ["steel"] }), f));
  assert.ok(ruleMatches(rule({ kinds: ["steel"] }), fissure({ isHard: true })));
  assert.ok(!ruleMatches(rule({ kinds: ["normal"] }), fissure({ isStorm: true })));
  assert.ok(!ruleMatches(rule({ planets: ["Mars"] }), f));
  assert.ok(!ruleMatches(rule({}), fissure({ isStorm: true })), "Void Storms only when ticked");
  assert.ok(ruleMatches(rule({ kinds: ["storm"] }), fissure({ isStorm: true })));
  // Several of one kind: any of them.
  const def = rule({ missions: ["Defense", "Mobile Defense"], tiers: ["Axi", "Neo"], kinds: ["steel", "storm"] });
  assert.ok(ruleMatches(def, fissure({ missionType: "Mobile Defense", tier: "Axi", isHard: true })));
  assert.ok(ruleMatches(def, fissure({ missionType: "Defense", tier: "Neo", isStorm: true })));
  assert.ok(!ruleMatches(def, fissure({ missionType: "Defense", tier: "Neo" })), "normal not ticked");
  assert.ok(!ruleMatches(def, fissure({ missionType: "Survival", tier: "Neo", isHard: true })));
  assert.equal(ruleLabel(rule({ tiers: ["Axi"], kinds: ["steel"] })), "Steel Path Axi fissure");
  assert.equal(ruleLabel(def), "Steel Path or Void Storm Axi or Neo Defense or Mobile Defense");
});

test("alerts saved before multi-choice carry over", () => {
  assert.deepEqual(normalizeRule({ id: "a", tier: "Axi", mission: "any", planet: "Sedna", mode: "steel" }), { id: "a", kinds: ["steel"], tiers: ["Axi"], missions: [], planets: ["Sedna"] });
  assert.deepEqual(normalizeRule({ id: "b", tier: "any", mission: "any", planet: "any", mode: "any" }), { id: "b", kinds: [], tiers: [], missions: [], planets: [] });
  assert.equal(normalizeRule(null), null);
  // Normal and Steel Path ticked is the same as nothing ticked; kinds keep their usual order.
  assert.deepEqual(tidyRule(rule({ kinds: ["steel", "normal"] })).kinds, []);
  assert.deepEqual(tidyRule(rule({ kinds: ["storm", "normal"] })).kinds, ["normal", "storm"]);
});

test("alerts read as words, the catch-all as Any fissure, and the same alert twice is spotted", () => {
  assert.equal(ruleLabel(rule({})), "Any fissure");
  assert.equal(ruleLabel(rule({ planets: ["Sedna"] })), "Any fissure on Sedna");
  assert.equal(ruleLabel(rule({ tiers: ["Lith"], missions: ["Capture"], planets: ["Void"] })), "Lith Capture on Void");
  assert.equal(ruleLabel(rule({ kinds: ["storm"] })), "Void Storm fissure");
  assert.ok(sameRule(rule({ id: "a", tiers: ["Lith", "Meso"] }), rule({ id: "b", tiers: ["Meso", "Lith"] })), "the id and the order don't make it a different alert");
  assert.ok(!sameRule(rule({ tiers: ["Lith"] }), rule({ tiers: ["Lith"], kinds: ["steel"] })));
});

// The world state writes a Void Storm's node with the bare planet ("Bendar Cluster (Earth)"); an
// older source wrote "(Earth Proxima)". Both are the same place.
const PROXIMAS = ["Earth", "Venus", "Saturn", "Neptune", "Pluto", "Veil"];
const storm = (planet: string, x: Partial<Fissure> = {}) => fissure({ node: `Bendar Cluster (${planet})`, missionType: "Skirmish", isStorm: true, ...x });

test("a Proxima place matches the Void Storms open there, whatever kinds the alert was saved with", () => {
  for (const p of PROXIMAS) {
    for (const node of [p, `${p} Proxima`]) {
      for (const kinds of [[], ["storm"], ["normal"], ["steel"], ["normal", "steel", "storm"]] as FissureRule["kinds"][]) {
        assert.ok(ruleMatches(rule({ kinds, planets: [`${p} Proxima`] }), storm(node)), `${p} Proxima, ${kinds.join("+") || "no kind"}, node (${node})`);
      }
      for (const other of PROXIMAS) if (other !== p) assert.ok(!ruleMatches(rule({ planets: [`${other} Proxima`] }), storm(node)), `${other} Proxima, node (${node})`);
    }
  }
  // As it comes off the disk, the first version's shape too.
  const saved = normalizeRule({ id: "a", tier: "any", mission: "any", planet: "Earth Proxima", mode: "any" })!;
  assert.deepEqual(matchedFissures([saved], [storm("Earth", { id: "s" }), fissure({ id: "n", node: "Mantle (Earth)" })], NOW).map((h) => h.fissure.id), ["s"]);
  // The era and the mission still count.
  assert.ok(!ruleMatches(rule({ tiers: ["Lith"], planets: ["Earth Proxima"] }), storm("Earth")));
  assert.ok(!ruleMatches(rule({ missions: ["Volatile"], planets: ["Earth Proxima"] }), storm("Earth")));
});

test("a Proxima alert doesn't go off for an ordinary fissure on the planet, nor a planet's for a storm", () => {
  for (const kinds of [[], ["normal"], ["steel"], ["storm"], ["normal", "steel", "storm"]] as FissureRule["kinds"][]) {
    assert.ok(!ruleMatches(rule({ kinds, planets: ["Earth Proxima"] }), fissure({ node: "Mantle (Earth)" })));
    assert.ok(!ruleMatches(rule({ kinds, planets: ["Earth Proxima"] }), fissure({ node: "Mantle (Earth)", isHard: true })));
  }
  assert.ok(!ruleMatches(rule({ planets: ["Earth"] }), storm("Earth")), "Void Storms only when ticked");
  // Earth with Void Storm ticked is its storms, as before.
  assert.ok(ruleMatches(rule({ kinds: ["storm"], planets: ["Earth"] }), storm("Earth")));
  assert.ok(ruleMatches(rule({ kinds: ["storm"], planets: ["Earth"] }), storm("Earth Proxima")));
  // Both sorts of place in one alert: the kinds are for the ordinary ones.
  const mixed = rule({ kinds: ["steel"], planets: ["Earth", "Saturn Proxima"] });
  assert.ok(ruleMatches(mixed, storm("Saturn")));
  assert.ok(!ruleMatches(mixed, storm("Earth")));
  assert.ok(ruleMatches(mixed, fissure({ node: "Mantle (Earth)", isHard: true })));
  assert.ok(!ruleMatches(mixed, fissure({ node: "Mantle (Earth)" })));
  assert.ok(!ruleMatches(mixed, fissure({ node: "Helene (Saturn)", isHard: true })));
});

test("an alert saved with the list's old Veil is the Veil Proxima's", () => {
  assert.equal(planetName("Veil"), "Veil Proxima");
  assert.equal(planetName("Earth"), "Earth");
  for (const kinds of [[], ["storm"]] as FissureRule["kinds"][]) assert.ok(ruleMatches(rule({ kinds, planets: ["Veil"] }), storm("Veil")));
  assert.ok(sameRule(rule({ planets: ["Veil"] }), rule({ planets: ["Veil Proxima"] })));
  assert.ok(!sameRule(rule({ planets: ["Earth"] }), rule({ planets: ["Earth Proxima"] })));
});

test("a Proxima alert keeps the kinds it was saved with, so another place can be picked later", () => {
  const load = (kinds: FissureRule["kinds"]) => normalizeRule({ id: "a", kinds, tiers: [], missions: [], planets: ["Earth Proxima"] })!;
  const sedna = fissure({ node: "Hydron (Sedna)" });
  for (const kinds of [[], ["normal"], ["steel"], ["storm"]] as FissureRule["kinds"][]) assert.deepEqual(load(kinds).kinds, kinds, kinds.join("+") || "no kind");
  // Changed as the form does it: the loaded alert with other places ticked, then tidied.
  const moved = (kinds: FissureRule["kinds"], planets: string[]) => ({ ...tidyRule({ ...load(kinds), planets }), id: "a" });
  assert.equal(ruleLabel(moved([], ["Sedna"])), "Any fissure on Sedna");
  assert.ok(ruleMatches(moved([], ["Sedna"]), sedna));
  assert.ok(ruleMatches(moved([], ["Sedna", "Earth Proxima"]), sedna));
  assert.ok(ruleMatches(moved([], ["Sedna", "Earth Proxima"]), storm("Earth")));
  assert.ok(ruleMatches(moved(["steel"], ["Sedna"]), fissure({ node: "Hydron (Sedna)", isHard: true })));
  assert.ok(!ruleMatches(moved(["steel"], ["Sedna"]), sedna));
});

test("the planet list has every Proxima place once, whatever is open", () => {
  const quiet = planetChoices(null);
  assert.equal(new Set(quiet).size, quiet.length);
  for (const p of PROXIMAS) assert.ok(quiet.includes(`${p} Proxima`));
  assert.ok(!quiet.includes("Veil"));
  // Storms open in all six, by either spelling: nothing new to offer.
  assert.deepEqual(planetChoices(PROXIMAS.flatMap((p) => [storm(p), storm(`${p} Proxima`)])), quiet);
  // A place it doesn't know yet joins the list; a node without one doesn't.
  assert.deepEqual(planetChoices([fissure({ node: "Somewhere (Tau)" }), storm("Tau"), fissure({ node: "SolNode999" }), storm("", { node: "CrewBattleNode999" })]), [...quiet, "Tau", "Tau Proxima"]);
});

test("a Proxima alert says Void Storm, the only kind there is", () => {
  const kept = (x: Partial<FissureRule>) => ({ ...tidyRule(rule(x)), id: "r" });
  assert.equal(ruleLabel(kept({ planets: ["Earth Proxima"] })), "Void Storm fissure on Earth Proxima");
  assert.equal(ruleLabel(kept({ kinds: ["steel"], tiers: ["Axi"], planets: ["Veil", "Earth Proxima"] })), "Void Storm Axi fissure on Veil Proxima or Earth Proxima");
  assert.equal(ruleLabel(kept({ planets: ["Sedna", "Earth Proxima"] })), "Any fissure on Sedna, or Void Storm fissure on Earth Proxima");
  assert.equal(ruleLabel(kept({ kinds: ["steel"], missions: ["Defense"], planets: ["Sedna", "Earth Proxima"] })), "Steel Path Defense on Sedna, or Void Storm Defense on Earth Proxima");
  assert.equal(ruleLabel(kept({ kinds: ["steel", "storm"], planets: ["Sedna", "Earth Proxima"] })), "Steel Path or Void Storm fissure on Sedna, or Void Storm fissure on Earth Proxima");
  assert.equal(ruleLabel(kept({ kinds: ["storm"], planets: ["Mars", "Earth Proxima"] })), "Void Storm fissure on Mars or Earth Proxima");
  // The same storms, whatever was ticked beside them.
  assert.ok(sameRule(kept({ planets: ["Earth Proxima"] }), kept({ kinds: ["storm"], planets: ["Earth Proxima"] })));
});

test("only open fissures are matched, each with the first rule it fits", () => {
  const rules = [rule({ id: "a", missions: ["Disruption"] }), rule({ id: "b" })];
  const hits = matchedFissures(rules, [fissure({ id: "1" }), fissure({ id: "2", missionType: "Spy" }), fissure({ id: "3", expiry: "2026-10-21T11:00:00Z" })], NOW);
  assert.deepEqual(hits.map((h) => [h.fissure.id, h.rule.id]), [["1", "a"], ["2", "b"]]);
});

test("world clocks: cycles still running, and the resets", () => {
  const live: Live = { fissures: [], resurgence: [], resurgenceExpiry: null, cycles: [{ key: "cetus", state: "day", expiry: "2026-10-21T12:30:00Z" }, { key: "earth", state: "night", expiry: "2026-10-21T11:00:00Z" }] };
  assert.deepEqual(cycleTimers(live, NOW).map((c) => [c.label, c.state, c.next]), [["Plains of Eidolon", "day", "night"], ["Earth", "day", "night"]]);
  // A clock whose state ran out before the next worldstate refresh rolls on by itself.
  const vallis: Live = { ...live, cycles: [{ key: "vallis", state: "warm", expiry: "2026-10-21T11:55:00Z" }] };
  assert.deepEqual(cycleTimers(vallis, NOW).map((c) => [c.state, c.ends]), [["cold", "2026-10-21T12:15:00.000Z"]]);
  assert.equal(nextDailyUtc(NOW), "2026-10-22T00:00:00.000Z");
  assert.deepEqual(resetTimers(live, NOW).map((r) => [r.key, r.ends]), [["daily", "2026-10-22T00:00:00.000Z"], ["weekly", "2026-10-26T00:00:00.000Z"]]);
  // The weekly reset names what resets, not a vague "traders".
  const weekly = resetTimers(live, NOW).find((r) => r.key === "weekly")!.state;
  assert.match(weekly, /Teshin/);
  assert.match(weekly, /Archimedea/);
  assert.doesNotMatch(weekly, /traders/);
});

test("an alert or a choice saved under a mission's words from before it had its name still matches", () => {
  const f = fissure({ missionType: "Convoy", missionWords: ["Convoy defense"] });
  for (const m of ["Convoy", "Convoy defense"]) {
    assert.ok(ruleMatches(rule({ missions: [m] }), f), m);
    const listed = chosenFissures([f], { kinds: ["normal"], eras: [], missions: [m], only: false }, [], NOW);
    assert.equal(listed.count, 1, `the Watching column's choice, ${m}`);
  }
  assert.ok(ruleMatches(rule({ missions: ["Convoy defense"] }), fissure({ missionType: "Convoy defense" })), "and while it has no name");
  assert.ok(!ruleMatches(rule({ missions: ["Defense"] }), f));
  assert.ok(!ruleMatches(rule({ missions: ["Convoy defense"] }), fissure({ missionType: "Defense" })));
});

test("an alert or a choice saved under the game's own key for a mission matches it, named or not", () => {
  const named = fissure({ missionType: "Convoy", missionWords: ["Convoy defense"] });
  const unnamed = fissure({ missionType: "Convoy defense" });
  for (const m of ["Convoy_defense", "MT_CONVOY_DEFENSE"]) {
    for (const f of [named, unnamed]) {
      assert.ok(ruleMatches(rule({ missions: [m] }), f), `${m}, ${f.missionType}`);
      assert.equal(chosenFissures([f], { kinds: ["normal"], eras: [], missions: [m], only: false }, [], NOW).count, 1, `the Watching column's choice, ${m}`);
    }
    assert.ok(!ruleMatches(rule({ missions: [m] }), fissure({ missionType: "Defense" })));
    assert.equal(missionName(m), "Convoy defense", "said in words");
    assert.deepEqual(missionTypes([unnamed], [m]).filter((x) => /convoy/i.test(x)), ["Convoy defense"], "offered once");
  }
  assert.equal(missionName("Mobile Defense"), "Mobile Defense");
});
