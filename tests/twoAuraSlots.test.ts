// A frame with two aura slots (Jade: one Omni, one Vazarin) holds two auras in a build: the slot
// layout, capacity and Forma, saved builds, pasted text, Nox's Frame's builds and the page's own
// helpers. Every other frame keeps its one, and a build saved before the second slot existed loads
// as it was, its aura in the first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel } from "../src/lib/core/model";
import type { Bundle, CatalogItem } from "../src/lib/core/types";
import { gearKindOf, missing, noxToBuild, parsePaste, sanitizeBuilds, saveBuild, slotLayout, tierOf, type Build } from "../src/lib/core/builds";
import { modIndex, suggest, toBuild, TIERS, type Owned } from "../src/lib/core/builds/suggest";
import { copyOfSuggestion, editorBuild, editorSlots, emptySlots, haveAllWord, linkOnly, placeIn } from "../src/lib/core/buildsPage";

// Game data from @wfcd/items, as the demo ships it (demo/README.md).
const demo = JSON.parse(readFileSync(new URL("../demo/dev-bundle.json", import.meta.url), "utf8")) as Bundle;
const CAT = new Map(demo.catalog.map((c) => [c.uniqueName, c]));
const mod = (name: string) => demo.catalog.find((c) => c.name === name && c.category === "Mods" && !/Beginner|Intermediate|PvP/.test(c.uniqueName))!;
const at = (name: string) => mod(name).uniqueName;
const jade = demo.catalog.find((c) => c.name === "Jade" && c.category === "Warframes")!;
const rhino = demo.catalog.find((c) => c.name === "Rhino Prime" && c.category === "Warframes")!;
const frame = (item: CatalogItem, extra: Partial<Build> = {}): Build => ({ id: "b1", item: item.uniqueName, kind: "warframe", mods: Array(8).fill(null), arcanes: [], shards: [], source: "mine", importedAt: 1, ...extra });
const reload = (b: Build): Build => sanitizeBuilds(JSON.parse(JSON.stringify([b])))[0];

// ---------------------------------------------------------------- layout

test("layout: Jade has a second aura slot, and no other gear in the game data does", () => {
  assert.deepEqual(jade.aura, ["aura", "vazarin"]);
  assert.equal(slotLayout("warframe", jade).aura, true);
  assert.equal(slotLayout("warframe", jade).aura2, true);
  const two = demo.catalog.filter((c) => {
    const kind = gearKindOf(c);
    return kind != null && slotLayout(kind, c).aura2;
  });
  assert.deepEqual(two.map((c) => c.name), ["Jade"]);
  assert.equal(slotLayout("warframe").aura2, false, "an item MyOrbiter doesn't know: the usual one");
  assert.equal(slotLayout("warframe", { aura: ["madurai"] }).aura2, false, "a list of one is one slot");
  // Everything else about Jade's layout is a frame's.
  assert.deepEqual({ ...slotLayout("warframe", jade), aura2: false }, slotLayout("warframe", rhino));
});

// ---------------------------------------------------------------- capacity

test("capacity: both auras add theirs, each by its own slot's polarity", () => {
  const cap = (extra: Partial<Build>) => tierOf(frame(jade, extra), jade, CAT);
  // Steel Charge (9, Madurai): 18 on the Omni slot. Rejuvenation (7, Vazarin): 14 on the Vazarin one.
  const both = cap({ aura: { path: at("Steel Charge") }, aura2: { path: at("Rejuvenation") } });
  assert.equal(both.capacity, 30 + 18 + 14);
  assert.deepEqual(both.slots.map((s) => [s.slot, s.name, s.polarity, s.drain]), [["aura", "Steel Charge", "universal", -18], ["aura2", "Rejuvenation", "vazarin", -14]]);
  assert.ok(both.reasons.some((r) => r.includes("with the Steel Charge aura on its Omni slot and the Rejuvenation aura on its Vazarin slot")), both.reasons.join(" / "));
  // Two auras neither on Vazarin: the bigger one takes the Omni slot, the other a fifth less (7 → 5).
  assert.equal(cap({ aura: { path: at("Steel Charge") }, aura2: { path: at("Energy Siphon") } }).capacity, 30 + 18 + 5);
  assert.equal(cap({ aura: { path: at("Steel Charge") } }).capacity, 30 + 18, "one aura: as before");
  assert.equal(cap({ aura2: { path: at("Rejuvenation"), rank: 0 } }).capacity, 30 + 4, "the second slot alone, at the rank wanted");
});

test("capacity: two auras are counted in the slots that suit them, whichever was written first", () => {
  const swapped = frame(jade, { aura: { path: at("Rejuvenation") }, aura2: { path: at("Steel Charge") } });
  const t = tierOf(swapped, jade, CAT);
  assert.equal(t.capacity, 30 + 18 + 14, "Steel Charge on the Omni slot, Rejuvenation on the Vazarin one");
  // The build's own order stays: each is still named by where the build has it.
  assert.deepEqual(t.slots.map((s) => [s.slot, s.name, s.polarity, s.drain]), [["aura", "Rejuvenation", "vazarin", -14], ["aura2", "Steel Charge", "universal", -18]]);
  assert.ok(t.reasons.includes("The auras fit best the other way round: Rejuvenation in the Vazarin slot, Steel Charge in the Omni slot."), t.reasons.join(" / "));
  assert.ok(!tierOf(frame(jade, { aura: swapped.aura2, aura2: swapped.aura }), jade, CAT).reasons.some((r) => /other way round/.test(r)), "already in the better order: nothing to say");
  assert.deepEqual(reload(swapped), swapped, "saved as the player wrote it");
  // One aura, put in the second slot: the Omni slot is free for it.
  assert.equal(tierOf(frame(jade, { aura2: { path: at("Steel Charge") } }), jade, CAT).capacity, 30 + 18);
});

test("capacity: no Forma is asked for where swapping the two auras is enough, in every order and pair", () => {
  // Drains 82 to 92: over what a Reactor and the auras as written give (81), within what they give swapped.
  const mods = ["Vitality", "Redirection", "Steel Fiber", "Intensify", "Stretch", "Streamline", "Primed Continuity", "Flow"].map((n) => ({ path: at(n) }));
  const one = tierOf(frame(jade, { mods, aura: { path: at("Rejuvenation") }, aura2: { path: at("Steel Charge") } }), jade, CAT);
  assert.ok(one.drain > 81 && one.drain <= 92, `drains ${one.drain}`);
  assert.deepEqual([one.catalyst, one.capacity, one.forma, one.capacityTier], [true, 92, 0, "medium"]);
  const auras = demo.catalog.filter((c) => c.compatName === "AURA" && c.baseDrain != null).map((c) => ({ path: c.uniqueName }));
  assert.ok(auras.length > 20);
  for (const a of auras) for (const b of auras) {
    if (a === b) continue;
    const x = tierOf(frame(jade, { mods, aura: a, aura2: b }), jade, CAT);
    const y = tierOf(frame(jade, { mods, aura: b, aura2: a }), jade, CAT);
    assert.deepEqual([x.capacity, x.drain, x.forma, x.tier], [y.capacity, y.drain, y.forma, y.tier], `${a.path} and ${b.path}`);
  }
});

test("capacity: a Forma can go on the second aura slot, named apart from the first", () => {
  // Ten-rank mods all round: well past what a Reactor gives, so Forma go in, the second aura's among them.
  const mods = ["Vitality", "Intensify", "Stretch", "Streamline", "Primed Continuity", "Flow", "Steel Fiber", "Redirection"].map((n) => ({ path: at(n) }));
  const t = tierOf(frame(jade, { mods, aura: { path: at("Steel Charge") }, aura2: { path: at("Energy Siphon") } }), jade, CAT);
  const step = t.formaPlan.find((f) => f.slot === "aura2");
  assert.ok(step, JSON.stringify(t.formaPlan));
  assert.deepEqual([step.polarity, step.mod, step.gain], ["naramon", "Energy Siphon", 14 - 5]);
  assert.equal(t.slots.find((s) => s.slot === "aura2")?.drain, -14);
  assert.ok(t.reasons.some((r) => r.includes("Energy Siphon (the second aura slot)")), t.reasons.join(" / "));
  assert.ok(!t.reasons.some((r) => /aura2/.test(r)));
});

test("capacity: only an aura counts in the second slot, and only on a frame that has one", () => {
  const wrong = tierOf(frame(jade, { aura2: { path: at("Intensify") } }), jade, CAT);
  assert.equal(wrong.capacity, 30);
  assert.ok(wrong.reasons.some((r) => r === "Intensify in the second aura slot isn't an aura: it adds no capacity."), wrong.reasons.join(" / "));
  const stray = tierOf(frame(rhino, { aura: { path: at("Steel Charge") }, aura2: { path: at("Rejuvenation") } }), rhino, CAT);
  assert.equal(stray.capacity, 30 + 18);
  assert.ok(stray.reasons.some((r) => r === "Rejuvenation left out of the count: Rhino Prime has no second aura slot."), stray.reasons.join(" / "));
  // A mod MyOrbiter doesn't know there: said like any other, never a guess.
  assert.deepEqual(tierOf(frame(jade, { aura2: { path: "/Lotus/Gone" } }), jade, CAT).unknown, ["/Lotus/Gone"]);
});

test("the tier and what's missing read the second aura too", () => {
  const model = buildModel({ ...demo, inventory: [] });
  const b = frame(jade, { aura: { path: at("Steel Charge") }, aura2: { path: at("Rejuvenation") } });
  const names = (x: Build) => missing(x, model).lines.filter((l) => l.kind === "mod").map((l) => l.name);
  assert.deepEqual(names(b), ["Steel Charge", "Rejuvenation"]);
  assert.deepEqual(names(frame(rhino, { aura: b.aura, aura2: b.aura2 })), ["Steel Charge"], "left out of the count, so not to get either");
  const rare = demo.catalog.find((c) => c.compatName === "AURA" && tierOf(frame(jade, { aura: { path: c.uniqueName } }), jade, CAT).tier !== "low")!;
  assert.equal(tierOf(frame(jade, { aura2: { path: rare.uniqueName } }), jade, CAT).tier, tierOf(frame(jade, { aura: { path: rare.uniqueName } }), jade, CAT).tier);
  // Left out of the count on a frame without the slot, it doesn't raise the tier either.
  const stray = tierOf(frame(rhino, { aura2: { path: rare.uniqueName } }), rhino, CAT);
  assert.deepEqual([stray.tier, stray.limits], ["low", []]);
  assert.ok(!tierOf(frame(rhino, { aura2: { path: "/Lotus/Gone" } }), rhino, CAT).unsure);
});

// ---------------------------------------------------------------- saved builds

/** Builds as `settings.builds` held them before a build could have a second aura: every field filled, written out by hand. */
const SAVED_BEFORE = [
  {
    id: "bjade1", item: "/Lotus/Powersuits/Choir/Choir", kind: "warframe", title: "Jade, Steel Path",
    aura: { path: "/Lotus/Upgrades/Mods/Aura/PlayerMeleeAuraMod", rank: 4 },
    exilus: { path: "/Lotus/Upgrades/Mods/Warframe/AvatarAbilityRangeMod" },
    mods: [{ path: "/Lotus/Upgrades/Mods/Warframe/AvatarHealthMaxMod", rank: 10 }, null, { path: "/Lotus/Upgrades/Mods/Warframe/AvatarAbilityStrengthMod" }, null, null, null, null, null],
    polarities: { aura: "universal", exilus: null, mods: ["naramon", null, "madurai", null, null, null, null, null] },
    arcanes: [{ path: "/Lotus/Upgrades/CosmeticEnhancers/Offensive/PowerStrengthOnKill", rank: 5 }],
    shards: [{ colour: "crimson", tauforged: true, stat: "Ability Strength" }],
    helminth: { ability: "Roar", replaces: "Light's Judgment" },
    catalyst: true, adapters: { exilus: true }, forma: 2,
    source: { url: "https://noxsframe.com/builds/abc-jade", site: "Nox's Frame" }, author: "ExamplePlayer", votes: 12, updatedAt: 1_780_000_000_000,
    importedAt: 1_780_000_100_000, gameUpdate: "39.1", favourite: true, tags: ["Steel Path"], note: "A note.",
  },
  { id: "bjade2", item: "/Lotus/Powersuits/Choir/Choir", kind: "warframe", mods: [null, null, null, null, null, null, null, null], arcanes: [], shards: [], source: "mine", importedAt: 5 },
  { id: "brhino", item: "/Lotus/Powersuits/Rhino/RhinoPrime", kind: "warframe", aura: { path: "/Lotus/Upgrades/Mods/Aura/PlayerMeleeAuraMod" }, mods: [null, null, null, null, null, null, null, null], polarities: { aura: "madurai" }, arcanes: [], shards: [], source: "pasted", importedAt: 6 },
];

test("a build saved before the second slot loads as it was, its aura in the first slot, and saves back the same", () => {
  const loaded = sanitizeBuilds(JSON.parse(JSON.stringify(SAVED_BEFORE)));
  assert.deepEqual(loaded, SAVED_BEFORE, "nothing dropped, nothing added");
  for (const b of loaded) assert.ok(!("aura2" in b) && !("aura2" in (b.polarities ?? {})), b.id);
  assert.deepEqual(sanitizeBuilds(JSON.parse(JSON.stringify(loaded))), SAVED_BEFORE, "again after a restart");
  // Another build saved beside them (one with two auras) leaves them as they were.
  const more = saveBuild(loaded, frame(jade, { id: "new", aura: { path: at("Steel Charge") }, aura2: { path: at("Rejuvenation") } }));
  assert.deepEqual(sanitizeBuilds(JSON.parse(JSON.stringify(more))).slice(1), SAVED_BEFORE);
  // Counted as before: rank 4 Steel Charge on the first (Omni) slot adds 16.
  const t = tierOf(loaded[0], jade, CAT);
  assert.equal(t.capacity, (t.catalyst ? 60 : 30) + 16);
  assert.deepEqual(t.slots.filter((s) => String(s.slot).startsWith("aura")).map((s) => s.slot), ["aura"]);
});

test("a build with two auras saves and loads whole, whatever frame it says it's for", () => {
  const b = frame(jade, { aura: { path: at("Steel Charge") }, aura2: { path: at("Rejuvenation"), rank: 3 }, polarities: { aura: "universal", aura2: "vazarin", mods: Array(8).fill(null) } });
  assert.deepEqual(reload(b), b);
  const second = frame(jade, { aura2: { path: at("Rejuvenation") } });
  assert.deepEqual(reload(second), second, "only the second slot filled: it stays the second");
  const stray = frame(rhino, { aura2: { path: at("Rejuvenation") } });
  assert.deepEqual(reload(stray), stray, "kept: loading never drops the player's mods");
  const broken = reload({ ...b, aura2: { path: 5 }, polarities: { aura2: "nonsense" } } as unknown as Build);
  assert.ok(!("aura2" in broken));
  assert.equal(broken.polarities?.aura2, null);
});

// ---------------------------------------------------------------- the editor

const keys = (b: Build, item: CatalogItem) => editorSlots(b, slotLayout(b.kind, item)).map((s) => s.key);
/** The editor's build with nothing touched: every slot gives back what it was opened with. */
const untouched = (b: Build, item: CatalogItem) => {
  const slots = editorSlots(b, slotLayout(b.kind, item));
  return { ...b, ...editorBuild(slots.map((s) => ({ key: s.key, mod: s.mod })), slotLayout(b.kind, item)) };
};

test("the editor: two aura slots for Jade, one for the rest, and a saved build comes out as it went in", () => {
  assert.deepEqual(keys(frame(jade), jade).slice(0, 3), ["aura", "aura2", "exilus"]);
  assert.deepEqual(editorSlots(frame(jade), slotLayout("warframe", jade)).slice(0, 2).map((s) => [s.role, s.label]), [["aura", "Aura"], ["aura", "Second aura"]]);
  assert.deepEqual(keys(frame(rhino), rhino), ["aura", "exilus", "m0", "m1", "m2", "m3", "m4", "m5", "m6", "m7", "a0", "a1"]);
  // An old build: its aura in the first slot, the second empty, and the same after a save.
  const [old] = sanitizeBuilds(JSON.parse(JSON.stringify(SAVED_BEFORE)));
  const slots = editorSlots(old, slotLayout("warframe", jade));
  assert.deepEqual(slots.slice(0, 2).map((s) => s.mod), [old.aura, null]);
  assert.deepEqual(reload(untouched(old, jade)), old);
  // Two auras: each stays in its slot, the second alone too.
  for (const b of [frame(jade, { aura: { path: at("Steel Charge") }, aura2: { path: at("Rejuvenation"), rank: 2 } }), frame(jade, { aura2: { path: at("Rejuvenation") } })]) assert.deepEqual(reload(untouched(b, jade)), b);
  assert.ok(!("aura2" in untouched(frame(rhino), rhino)), "other frames' builds gain nothing");
});

test("the editor shows a second aura saved for a frame without the slot, so a save never drops it unseen", () => {
  const stray = frame(rhino, { aura: { path: at("Steel Charge") }, aura2: { path: at("Rejuvenation") } });
  assert.deepEqual(keys(stray, rhino).slice(0, 3), ["aura", "aura2", "exilus"]);
  assert.deepEqual(reload(untouched(stray, rhino)), stray);
});

// ---------------------------------------------------------------- pasted text

test("paste: Jade's two auras go in her two slots, in the order read unless a label says which; a third is said", () => {
  for (const text of ["Aura: Steel Charge R3\nAura: Rejuvenation\nVitality", "Auras: Steel Charge R3, Rejuvenation\nVitality", "Aura 1: Steel Charge R3\nAura 2: Rejuvenation\nVitality", "Aura: Steel Charge R3\nSecond aura: Rejuvenation\nVitality", "Steel Charge R3, Rejuvenation, Vitality"]) {
    const r = parsePaste(text, jade, CAT);
    assert.deepEqual(r.build.aura, { path: at("Steel Charge"), rank: 3 }, text);
    assert.deepEqual(r.build.aura2, { path: at("Rejuvenation") }, text);
    assert.deepEqual(r.matched.map((m) => m.as), ["aura", "aura", "mod"], text);
    assert.deepEqual([r.leftOut, r.unmatched], [[], []], text);
  }
  // A label that names the second slot is taken at its word, whatever comes first.
  for (const text of ["Aura 2: Rejuvenation\nAura 1: Steel Charge", "2nd aura: Rejuvenation\nSteel Charge", "Second aura: Rejuvenation\nAura: Steel Charge"]) {
    const { build: b } = parsePaste(text, jade, CAT);
    assert.deepEqual([b.aura, b.aura2], [{ path: at("Steel Charge") }, { path: at("Rejuvenation") }], text);
  }
  const alone = parsePaste("Second aura: Rejuvenation", jade, CAT).build;
  assert.ok(!alone.aura);
  assert.deepEqual(alone.aura2, { path: at("Rejuvenation") });
  const three = parsePaste("Steel Charge, Rejuvenation, Energy Siphon", jade, CAT);
  assert.deepEqual(three.leftOut.map((l) => [l.name, l.why]), [["Energy Siphon", "only 2 aura slots"]]);
  const twice = parsePaste("Steel Charge, Steel Charge", jade, CAT);
  assert.ok(!("aura2" in twice.build), "one name, one slot");
  assert.ok(!("aura2" in parsePaste("Aura: Steel Charge", jade, CAT).build));
});

test("paste: another frame still keeps its first aura and says the second was left out", () => {
  const r = parsePaste("Aura: Steel Charge\nRejuvenation\nVitality", rhino, CAT);
  assert.deepEqual(r.build.aura, { path: at("Steel Charge") });
  assert.ok(!("aura2" in r.build));
  assert.deepEqual(r.leftOut.map((l) => [l.name, l.why]), [["Rejuvenation", "a second aura"]]);
});

test("a name picked after a paste fills Jade's second aura slot once the first is taken", () => {
  const pick = (b: Build, name: string, item: CatalogItem) => placeIn(b, at(name), mod(name), null, item);
  const one = pick(frame(jade), "Steel Charge", jade);
  assert.deepEqual([one.slot, one.build.aura, "aura2" in one.build], ["aura", { path: at("Steel Charge") }, false]);
  const two = pick(one.build, "Rejuvenation", jade);
  assert.deepEqual([two.slot, two.why, two.build.aura, two.build.aura2], ["aura", null, one.build.aura, { path: at("Rejuvenation") }]);
  assert.match(pick(two.build, "Rejuvenation", jade).why ?? "", /in the build already/);
  assert.match(pick(two.build, "Energy Siphon", jade).why ?? "", /2 aura slots are taken/);
  assert.match(pick({ ...frame(rhino), aura: one.build.aura }, "Rejuvenation", rhino).why ?? "", /the aura slot is taken/);
});

// ---------------------------------------------------------------- Nox's Frame

const nox = (warframe: Record<string, unknown>, item: CatalogItem = jade) => noxToBuild({ warframe: { itemId: item.uniqueName, slots: [], ...warframe } }, item, CAT, { now: 1 })!;
const slot = (name: string | null, polarity: string | null, rank = 5) => ({ modId: name && at(name), polarity, rank });

test("Nox's Frame: a second aura is read as a list in `aura` or beside it, by what it holds", () => {
  // How the site writes Jade's second aura hasn't been seen: these are the shapes read, not a page's.
  for (const sec of [{ aura: [slot("Steel Charge", "universal"), slot("Rejuvenation", "vazarin", 3)] }, { aura: slot("Steel Charge", "universal"), aura2: slot("Rejuvenation", "vazarin", 3) }]) {
    const { build: b, notes } = nox(sec);
    assert.deepEqual(b.aura, { path: at("Steel Charge"), rank: 5 });
    assert.deepEqual(b.aura2, { path: at("Rejuvenation"), rank: 3 });
    assert.deepEqual([b.polarities?.aura, b.polarities?.aura2], ["universal", "vazarin"]);
    assert.deepEqual(notes, []);
    assert.deepEqual(reload(b), b);
  }
  const second = nox({ aura: [slot(null, "universal", 0), slot("Rejuvenation", "vazarin")] }).build;
  assert.ok(!second.aura);
  assert.deepEqual(second.aura2, { path: at("Rejuvenation"), rank: 5 }, "an empty first slot stays empty");
  const one = nox({ aura: slot("Steel Charge", "universal") });
  assert.ok(!("aura2" in one.build) && !("aura2" in one.build.polarities!), "one aura, as the pages read so far have it");
});

test("Nox's Frame: an aura with no slot for it is said, never dropped in silence", () => {
  const r = nox({ aura: slot("Steel Charge", "madurai"), aura2: slot("Rejuvenation", null) }, rhino);
  assert.deepEqual(r.build.aura, { path: at("Steel Charge"), rank: 5 });
  assert.ok(!("aura2" in r.build));
  assert.deepEqual(r.notes, ["Rejuvenation left out: Rhino Prime has one aura slot"]);
  const three = nox({ aura: [slot("Steel Charge", null), slot("Rejuvenation", null), slot("Energy Siphon", null)] });
  assert.deepEqual(three.notes, ["Energy Siphon left out: Jade has 2 aura slots"]);
  const twice = nox({ aura: [slot("Steel Charge", null), slot("Steel Charge", null)] });
  assert.ok(!twice.build.aura2);
  assert.deepEqual(twice.notes, ["Steel Charge is set in both aura slots on Nox's Frame: kept once"]);
  assert.deepEqual(nox({ aura: slot("Steel Charge", null), auraNote: "x", aura2: slot(null, null, 0) }, rhino).notes, [], "nothing in it: nothing to say");
});

// ---------------------------------------------------------------- the page's helpers

test("the page: empty slots, a link-only build and a suggestion's copy all know the second aura", () => {
  const full = frame(jade, { mods: Array(8).fill({ path: at("Vitality") }), exilus: { path: at("Stretch") }, arcanes: [{ path: "/a" }, { path: "/b" }], aura: { path: at("Steel Charge") } });
  assert.deepEqual(emptySlots(full, jade), { mods: 0, others: ["the second aura"] });
  assert.equal(haveAllWord(emptySlots({ ...full, aura2: { path: at("Rejuvenation") } }, jade)), "You have everything it takes");
  assert.deepEqual(emptySlots({ ...full, item: rhino.uniqueName }, rhino).others, []);
  assert.ok(!("aura2" in linkOnly({ ...full, aura2: { path: at("Rejuvenation") } })), "an Overframe build keeps none of its mods");
  const live = { ...full, source: "orbiter" as const };
  assert.ok(copyOfSuggestion({ ...live, id: "c" }, live));
  assert.ok(!copyOfSuggestion({ ...live, id: "c", aura2: { path: at("Rejuvenation") } }, live), "the player added an aura: no longer a copy");
});

test("MyOrbiter's suggestion for Jade says the second aura slot is there to fill", () => {
  const index = modIndex(demo.catalog);
  const all: Owned = new Map([...index.byName.values()].map((m) => [m.uniqueName, m.maxRank ?? 0]));
  for (const tier of TIERS) {
    const s = suggest(jade, tier, all, index);
    assert.match(s.note, /Jade has a second aura slot: MyOrbiter's suggestion leaves it empty/);
    assert.doesNotMatch(s.note, /hold one aura/);
    assert.ok(tierOf(toBuild(s) as unknown as Build, jade, CAT).fits);
    assert.doesNotMatch(suggest(rhino, tier, all, index).note, /second aura/);
  }
});
