// Builds: reading a build from pasted text (parse.ts). Every sample is written for the test:
// MyOrbiter never fetches build pages.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parsePaste,
} from "../src/lib/core/builds";
import { CAT, item, P, NOW } from "./support/buildsCatalog";

// ---------------------------------------------------------------- the paste parser

const FRAME_PAGE = `Rhino Prime - Iron Skin tank (Update 39)
Aura: Steel Charge
Exilus: Adaptation
Mods:
• Umbral Vitality R10
• Umbral Fiber (rank 10)
• Umbral Intensify [8]
• Primed Continuity (7/10)
• Stretch? no: Streamline max, Vitality
• Intensify
Arcanes: Arcane Energize, Arcane Grace, Molt Augmented
Orokin Reactor, 5 Forma (3 Umbral Forma)
2x Tauforged Azure Archon Shard: Health
Tauforged Crimson Archon Shard (Ability Strength)
Amber Archon Shard - Casting Speed
Helminth: Roar replacing Rhino Stomp
Notes: Iron Skin scales with armor, so Umbral Fiber is a must.`;

test("a build page copied whole is read: slots, ranks, arcanes, forma, reactor, shards, Helminth", () => {
  const r = parsePaste(FRAME_PAGE, item(P.rhino), CAT, { now: NOW });
  const b = r.build;
  assert.equal(b.kind, "warframe");
  assert.equal(b.source, "pasted");
  assert.equal(b.importedAt, NOW);
  assert.deepEqual(b.aura, { path: P.steelCharge });
  assert.deepEqual(b.exilus, { path: P.adaptation });
  assert.deepEqual(b.mods.slice(0, 7), [
    { path: P.umbralVitality, rank: 10 },
    { path: P.umbralFiber, rank: 10 },
    { path: P.umbralIntensify, rank: 8 },
    { path: P.primedContinuity, rank: 7 },
    { path: P.streamline },
    { path: P.vitality },
    { path: P.intensify },
  ]);
  assert.equal(b.mods.length, 8, "padded to the frame's eight slots");
  assert.equal(b.mods[7], null);
  assert.deepEqual(b.arcanes, [{ path: P.energize }, { path: P.grace }]);
  assert.deepEqual(r.leftOut, [{ name: "Molt Augmented", path: P.moltAugmented, why: "only 2 arcane slots" }]);
  assert.equal(b.catalyst, true);
  assert.equal(b.forma, 8, "5 Forma and 3 Umbra Forma");
  assert.ok(r.notes.some((n) => /3 of the Forma are Umbra/.test(n)));
  assert.deepEqual(b.shards, [
    { colour: "azure", tauforged: true, stat: "Health" },
    { colour: "azure", tauforged: true, stat: "Health" },
    { colour: "crimson", tauforged: true, stat: "Ability Strength" },
    { colour: "amber", tauforged: false, stat: "Casting Speed" },
  ]);
  assert.deepEqual(b.helminth, { ability: "Roar", replaces: "Rhino Stomp" });
  assert.equal(b.gameUpdate, "39");
  // The title line names the frame and an ability: neither is reported as an unknown mod.
  assert.deepEqual(r.unmatched.map((u) => u.text), ["Stretch"]);
  assert.ok(r.matched.every((x) => x.via === "exact"));
});

test("a chat message: names among other words, commas and plus signs, lowercase", () => {
  const msg = "running serration r10, split chamber, vital sense + point strike on my braton w/ catalyst and 2 forma. hellfire rank 3";
  const r = parsePaste(msg, item(P.braton), CAT, { now: NOW });
  assert.deepEqual(r.build.mods.filter(Boolean), [{ path: P.serration, rank: 10 }, { path: P.splitChamber }, { path: P.vitalSense }, { path: P.pointStrike }, { path: P.hellfire, rank: 3 }]);
  assert.equal(r.build.catalyst, true);
  assert.equal(r.build.forma, 2);
  assert.deepEqual(r.unmatched, []);
});

test("in a sentence, a one-word name counts only with a capital; labels and prose don't become names", () => {
  const prose = "I tried this for a while and found that the vitality boost is nice but you should really put Intensify in for strength builds.";
  const r = parsePaste(prose, item(P.rhino), CAT, { now: NOW });
  assert.deepEqual(r.build.mods.filter(Boolean), [{ path: P.intensify }]);
  assert.deepEqual(r.unmatched, []);
});

test("ranks next to names: R10, rank 5, (3/5), [10], max, unranked; capped at the mod's max", () => {
  const r = parsePaste("Serration rank 5\nSplit Chamber (3/5)\nVital Sense [12]\nPoint Strike unranked\nHellfire max", item(P.braton), CAT, { now: NOW });
  assert.deepEqual(r.build.mods.filter(Boolean), [
    { path: P.serration, rank: 5 },
    { path: P.splitChamber, rank: 3 },
    { path: P.vitalSense, rank: 5 },
    { path: P.pointStrike, rank: 0 },
    { path: P.hellfire },
  ]);
});

test("typos and mods for other gear come back unmatched with suggestions; nothing is placed for them", () => {
  const r = parsePaste("- Serraton\n- Hornet Strike\n- Split Chamber\n- Split Chamber", item(P.braton), CAT, { now: NOW });
  assert.deepEqual(r.build.mods.filter(Boolean), [{ path: P.splitChamber }]);
  const byText = Object.fromEntries(r.unmatched.map((u) => [u.text, u]));
  assert.equal(byText["Serraton"].reason, "unknown");
  assert.equal(byText["Serraton"].suggestions[0].name, "Serration");
  assert.equal(byText["Hornet Strike"].reason, "wrong-gear");
  assert.deepEqual(r.leftOut, [{ name: "Split Chamber", path: P.splitChamber, why: "listed twice" }]);
});

test("a ninth mod goes to the exilus slot, said in a note; a riven is skipped with a note", () => {
  const nine = [P.serration, P.splitChamber, P.vitalSense, P.pointStrike, P.hellfire, P.infectedClip, P.stormbringer, P.serrationMid, P.vigilante].map((p) => CAT.get(p)!.name);
  nine[7] = "Flawed Serration";
  const r = parsePaste(`${nine.join("\n")}\nRiven (optional)`, item(P.braton), CAT, { now: NOW });
  assert.equal(r.build.mods.filter(Boolean).length, 8);
  assert.deepEqual(r.build.exilus, { path: P.vigilante });
  assert.ok(r.notes.some((n) => /exilus slot/.test(n)));
  assert.ok(r.notes.some((n) => /riven/.test(n)));
});

test("a stance goes to the stance slot; an aura on a weapon has nowhere to go", () => {
  const r = parsePaste("Crimson Dervish, Pressure Point", item(P.nikana), CAT, { now: NOW });
  assert.deepEqual(r.build.stance, { path: P.crimsonDervish });
  assert.ok(r.matched.find((x) => x.path === P.crimsonDervish)?.note?.includes("stance"));
  assert.deepEqual(r.build.mods.filter(Boolean), [{ path: P.pressurePoint }]);
  const w = parsePaste("Steel Charge", item(P.braton), CAT, { now: NOW });
  assert.equal(w.unmatched[0]?.reason, "wrong-gear");
});

test("Helminth by ability number; shards and Helminth on a weapon are noted, not kept", () => {
  const r = parsePaste("Helminth: Nourish over 3", item(P.rhino), CAT, { now: NOW });
  assert.deepEqual(r.build.helminth, { ability: "Nourish", replaces: "Roar" });
  const odd = parsePaste("Helminth: Nourish replacing Smash", item(P.rhino), CAT, { now: NOW });
  assert.ok(odd.notes.some((n) => /Smash isn't one of Rhino Prime's abilities/.test(n)));
  const w = parsePaste("Nourish replacing Roar\nAzure Archon Shard: Health", item(P.braton), CAT, { now: NOW });
  assert.equal(w.build.helminth, undefined);
  assert.deepEqual(w.build.shards, [], "a weapon keeps no Archon Shards");
  assert.ok(w.notes.some((n) => /only for warframes/.test(n)));
  assert.ok(w.notes.some((n) => /warframes only: left out/.test(n)));
  // Six shards on a weapon: dropped with the one note, not "the first five were kept".
  const six = parsePaste("6x Crimson Archon Shard\nSerration", item(P.braton), CAT, { now: NOW });
  assert.deepEqual(six.build.shards, []);
  assert.ok(!six.notes.some((n) => /first five were kept/.test(n)));
});

test("\"X instead of Y\" between mods is a mod swap, never a Helminth line", () => {
  // On a warframe: the build as listed keeps Intensify; Vitality is said as a swap for it.
  const r = parsePaste("Intensify, Streamline\nVitality instead of Intensify", item(P.rhino), CAT, { now: NOW });
  assert.equal(r.build.helminth, undefined);
  assert.deepEqual(r.build.mods.filter(Boolean).map((m) => m!.path), [P.intensify, P.streamline]);
  assert.deepEqual(r.leftOut, [{ name: "Vitality", path: P.vitality, why: "a swap for Intensify" }]);
  assert.ok(!r.notes.some((n) => /Helminth/.test(n)), JSON.stringify(r.notes));
  // On its own line, the name swapped out is still read; "in place of" and "replacing" read the same.
  for (const verb of ["instead of", "in place of", "replacing", "replaces"]) {
    const one = parsePaste(`Vitality ${verb} Intensify`, item(P.rhino), CAT, { now: NOW });
    assert.equal(one.build.helminth, undefined, verb);
    assert.deepEqual(one.build.mods.filter(Boolean), [{ path: P.intensify }], verb);
    assert.deepEqual(one.leftOut.map((l) => l.why), ["a swap for Intensify"], verb);
  }
  // On a weapon: no "Helminth is only for warframes" note, and neither mod is lost.
  const w = parsePaste("Serration instead of Split Chamber", item(P.braton), CAT, { now: NOW });
  assert.ok(!w.notes.some((n) => /Helminth/.test(n)), JSON.stringify(w.notes));
  assert.deepEqual(w.build.mods.filter(Boolean), [{ path: P.splitChamber }]);
  assert.deepEqual(w.leftOut, [{ name: "Serration", path: P.serration, why: "a swap for Split Chamber" }]);
  // A swap's name that is in the build already is simply in it.
  const both = parsePaste("Serration, Split Chamber\nSerration instead of Split Chamber", item(P.braton), CAT, { now: NOW });
  assert.deepEqual(both.leftOut, []);
  // "over" and "on" are Helminth words only on a line that says Helminth.
  const over = parsePaste("Use Vitality over Intensify, replace if you like", item(P.rhino), CAT, { now: NOW });
  assert.equal(over.build.helminth, undefined);
  assert.equal(over.build.mods.filter(Boolean).length, 2);
});

test("a Helminth line is never overwritten: the one that says Helminth wins, else the first", () => {
  const two = parsePaste("Helminth: Roar replacing Rhino Stomp\nNourish replacing Iron Skin\nVitality instead of Intensify", item(P.rhino), CAT, { now: NOW });
  assert.deepEqual(two.build.helminth, { ability: "Roar", replaces: "Rhino Stomp" });
  assert.ok(two.notes.some((n) => /second Helminth line \(Nourish replacing Iron Skin\) was left out/.test(n)), JSON.stringify(two.notes));
  const said = parsePaste("Nourish replacing Iron Skin\nHelminth: Roar replacing Rhino Stomp", item(P.rhino), CAT, { now: NOW });
  assert.deepEqual(said.build.helminth, { ability: "Roar", replaces: "Rhino Stomp" }, "a line that says Helminth wins over one that doesn't");
  const first = parsePaste("Helminth: Roar replacing Rhino Stomp\nSubsume: Nourish replacing Iron Skin", item(P.rhino), CAT, { now: NOW });
  assert.deepEqual(first.build.helminth, { ability: "Roar", replaces: "Rhino Stomp" });
});

test("a shard count without an x, and a rank after a dash, are read", () => {
  const r = parsePaste("2 Crimson Archon Shards (Ability Strength), 3 Azure Archon Shards (Health)", item(P.rhino), CAT, { now: NOW });
  assert.deepEqual(r.build.shards.map((x) => x.colour), ["crimson", "crimson", "azure", "azure", "azure"]);
  // A rank before a shard isn't its count.
  const ranked = parsePaste("Intensify rank 5 Crimson Archon Shard", item(P.rhino), CAT, { now: NOW });
  assert.equal(ranked.build.shards.length, 1);
  const dash = parsePaste("Primed Continuity - R5\nIntensify – rank 3\nStreamline - max", item(P.rhino), CAT, { now: NOW });
  assert.deepEqual(dash.build.mods.filter(Boolean), [{ path: P.primedContinuity, rank: 5 }, { path: P.intensify, rank: 3 }, { path: P.streamline }]);
  assert.deepEqual(dash.unmatched, []);
});

/** The processor time one reading of `text` takes, in ms: time spent waiting for a core isn't in it. */
function readingTime(text: string): number {
  const before = process.cpuUsage();
  parsePaste(text, item(P.rhino), CAT, { now: NOW });
  const used = process.cpuUsage(before);
  return (used.user + used.system) / 1000;
}

/**
 * Reading `long` takes less than `times` as long as reading `short`. A busy or slow machine slows
 * both, so the limit moves with it. The fastest of five readings each, taken in turn; a reading far
 * past the limit ends it, so that a pattern that blows up fails without being read five times.
 */
function growsNoFasterThan(times: number, short: string, long: string, what: string) {
  let a = Infinity;
  let b = Infinity;
  let limit = 0;
  for (let i = 0; i < 5; i++) {
    a = Math.min(a, readingTime(short));
    b = Math.min(b, readingTime(long));
    // A reading of about a millisecond is too short to scale a limit from.
    limit = times * Math.max(a, 1);
    if (b > 10 * limit) break;
  }
  console.log(`${what}: ${a.toFixed(1)} ms, then ${b.toFixed(1)} ms (limit ${limit.toFixed(1)} ms)`);
  assert.ok(b < limit, `${what}: ${b.toFixed(1)} ms against ${a.toFixed(1)} ms for the shorter paste`);
}

test("a pasted line built to make the Helminth pattern backtrack reads in time that grows with its length", () => {
  // "helminth " then "a on " over and over, ending in "!": each start tries each " on ", and the
  // second name then runs to the "!" and fails.
  const line = (size: number) => {
    const text = `helminth ${"a on ".repeat(Math.ceil(size / 5))}`.slice(0, size - 1) + "!";
    assert.equal(text.length, size);
    return text;
  };
  readingTime(line(200)); // the first reading also builds the catalog's name index
  // Each size against the one before it, smallest first, with four times the length's own growth
  // allowed: a failure shows before the longest lines are read.
  const sizes = [50, 200, 800, 5_000, 20_000];
  for (let i = 1; i < sizes.length; i++) {
    growsNoFasterThan(4 * (sizes[i] / sizes[i - 1]), line(sizes[i - 1]), line(sizes[i]), `${sizes[i]} characters`);
  }
  // The same, cut by commas into stretches of the longest length the pattern reads: about ten times
  // the stretches, with three times that growth allowed. Both lines stay under the 20,000 characters
  // that are read: a stretch cut in half matches, and ends the search early.
  const stretch = `${"a on ".repeat(40)}`.slice(0, 199) + "!";
  const stretches = (n: number) => {
    const text = `helminth ${Array(n).fill(stretch).join(",")}`;
    assert.ok(text.length <= 20_000, `${n} stretches: ${text.length} characters`);
    return text;
  };
  growsNoFasterThan(30, stretches(10), stretches(99), "99 stretches of 200 characters");
});

test("a long run of spaces after a rank, a forma count or a shard, or of question marks, reads in well under a second", () => {
  // Each pattern once had two runs of spaces side by side, so a line of spaces was tried every way
  // it can be split in two: a 20,000-character line took about half a second.
  const lines: [string, string][] = [
    ["a rank", "r" + " ".repeat(19_998) + "x"],
    ["a forma count", "1" + " ".repeat(19_998) + "!"],
    ["a shard", "crimson shard:" + " ".repeat(19_985) + ","],
    ["a loose shard", "Shards: crimson:" + " ".repeat(19_983) + ","],
    ["a label", "aura" + " ".repeat(19_995) + "x"],
    // Not spaces: a run of "?" read as a name's end marks, tried from each of its characters.
    ["a run of question marks", "?".repeat(19_998) + "zq"],
  ];
  for (const [what, line] of lines) {
    assert.equal(line.length, 20_000);
    const t0 = performance.now();
    parsePaste(line, item(P.rhino), CAT, { now: NOW });
    const ms = performance.now() - t0;
    console.log(`${what}, 20,000 characters: ${ms.toFixed(1)} ms`);
    assert.ok(ms < 250, `${what}: ${Math.round(ms)} ms`);
  }
});

test("a name with marks after it reads as the name", () => {
  const r = parsePaste("Serration?!\nSplit Chamber...\nVital Sense…", item(P.braton), CAT, { now: NOW });
  assert.deepEqual(r.build.mods.filter(Boolean), [{ path: P.serration }, { path: P.splitChamber }, { path: P.vitalSense }]);
});

test("a rank, a forma count and a shard read the same with spaces around their parts", () => {
  const r = parsePaste("Serration r  :  10\nSplit Chamber rank 5\n2 x  Forma\n3 Umbra Forma\nCrimson Archon Shard :  Ability Strength\nAzure shard (Health)", item(P.braton), CAT, { now: NOW });
  assert.deepEqual(r.build.mods.filter(Boolean), [{ path: P.serration, rank: 10 }, { path: P.splitChamber, rank: 5 }]);
  const w = parsePaste("Crimson Archon Shard :  Ability Strength\nAzure Archon Shard - Health  \n2 x  Forma", item(P.rhino), CAT, { now: NOW });
  assert.deepEqual(w.build.shards, [{ colour: "crimson", tauforged: false, stat: "Ability Strength" }, { colour: "azure", tauforged: false, stat: "Health" }]);
  assert.equal(w.build.forma, 2);
  const s = parsePaste("Shards: crimson : Ability Strength, azure", item(P.rhino), CAT, { now: NOW });
  assert.deepEqual(s.build.shards, [{ colour: "crimson", tauforged: false, stat: "Ability Strength" }, { colour: "azure", tauforged: false }]);
});

test("a whole build on one long line keeps its Helminth", () => {
  const line = "Rhino build for steel path, all mods maxed: Steel Charge, Primed Continuity, Intensify, Umbral Vitality, Umbral Fiber, Umbral Intensify, Streamline, Adaptation, Iron Shrapnel, Arcane Energize, Arcane Grace, Roar replacing Rhino Stomp, 5 Forma";
  assert.ok(line.length > 200);
  const r = parsePaste(line, item(P.rhino), CAT, { now: NOW });
  assert.deepEqual(r.build.helminth, { ability: "Roar", replaces: "Rhino Stomp" });
  assert.ok(!r.unmatched.some((u) => /roar|stomp/i.test(u.text)), JSON.stringify(r.unmatched));
});

test("a very long paste is read up to its first 20,000 characters, and says so", () => {
  // Ranks are taken out one by one, the line rebuilt each time: a paste of hundreds of thousands
  // of characters would take seconds.
  const text = "Vitality\n" + "r 1 ".repeat(50_000);
  // Ten times the characters that are read, in about the time those alone take.
  readingTime(text.slice(0, 20_000));
  growsNoFasterThan(3, text.slice(0, 20_000), text, `${text.length} characters`);
  const r = parsePaste(text, item(P.rhino), CAT, { now: NOW });
  assert.deepEqual(r.build.mods.filter(Boolean), [{ path: P.vitality }]);
  assert.ok(r.notes.includes("Only the first 20,000 characters were read."), r.notes.join(" | "));
  // A paste of that size or less has no such note.
  assert.ok(!parsePaste("Vitality", item(P.rhino), CAT, { now: NOW }).notes.some((n) => /first 20,000/.test(n)));
});

test("Necramechs get twelve slots, and a gear kind can be given for what the catalog can't say", () => {
  const r = parsePaste("Necramech Vitality", item(P.voidrig), CAT, { now: NOW });
  assert.equal(r.build.kind, "necramech");
  assert.equal(r.build.mods.length, 12);
  assert.throws(() => parsePaste("x", { uniqueName: "/Lotus/Types/Items/MiscItems/Forma", name: "Forma", category: "Misc" }, CAT));
  assert.equal(parsePaste("Pressure Point", { uniqueName: "/Lotus/Exalted/Blade", name: "Exalted Blade", category: "Misc" }, CAT, { kind: "exalted" }).build.kind, "exalted");
});

test("a name not matched keeps the slot its line named, for the dialog to place a pick there", () => {
  const r = parsePaste("Exilus: Zzqx Blorp\nIntensify, Vitality", item(P.rhino), CAT, { now: NOW });
  const u = r.unmatched.find((x) => /zzqx/i.test(x.text));
  assert.ok(u, "the typo is left to pick");
  assert.equal(u.as, "exilus");
});

test("a mod swap on a line that says Helminth is still a swap", () => {
  const r = parsePaste("Helminth: Roar; Vitality instead of Intensify", item(P.rhino), CAT, { now: NOW });
  assert.equal(r.build.helminth, undefined, "no ability said what it replaces: no Helminth");
  // As on any line: the mod it stands in for goes in, the other is offered as its swap.
  assert.ok(r.build.mods.some((m) => m?.path === P.intensify), "the mod listed goes in");
  assert.ok(r.leftOut.some((l) => l.path === P.vitality && /swap for Intensify/.test(l.why)), "the other is its swap");
  assert.ok(r.notes.some((n) => /Helminth line/.test(n)), "the Helminth line said as not read");
  // Unlabelled, with the word in it: the same.
  const u = parsePaste("Helminth Roar, Vitality instead of Intensify", item(P.rhino), CAT, { now: NOW });
  assert.equal(u.build.helminth, undefined);
  assert.ok(u.build.mods.some((m) => m?.path === P.intensify));
  assert.ok(u.leftOut.some((l) => l.path === P.vitality));
  // A real one on such a line still reads.
  const ok = parsePaste("Helminth: Roar replacing Rhino Stomp; Vitality instead of Intensify", item(P.rhino), CAT, { now: NOW });
  assert.deepEqual(ok.build.helminth, { ability: "Roar", replaces: "Rhino Stomp" });
  assert.ok(ok.build.mods.some((m) => m?.path === P.intensify));
  assert.ok(ok.leftOut.some((l) => l.path === P.vitality));
});

test("an ability whose name holds a mod's is still read as the Helminth ability on a bare line", () => {
  // "Vitality Surge" holds "Vitality", "Hellfire Breath" holds "Hellfire": neither is a mod.
  for (const ability of ["Vitality Surge", "Hellfire Breath"]) {
    const r = parsePaste(`${ability} replacing Rhino Stomp`, item(P.rhino), CAT, { now: NOW });
    assert.deepEqual(r.build.helminth, { ability, replaces: "Rhino Stomp" }, ability);
  }
  // A mod name in full, rank and all, is a swap.
  const r = parsePaste("Vitality R10 replacing Intensify", item(P.rhino), CAT, { now: NOW });
  assert.equal(r.build.helminth, undefined);
});
