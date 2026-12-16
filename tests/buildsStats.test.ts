// Builds: the reader that turns a mod's or an arcane's effect text into numbers (stats.ts). Every
// line of the demo item data's mods and arcanes comes out plain, conditional or not counted, none
// dropped and none read in part; the frame and weapon effects a build's switches will start with
// read as they will need them; text the reader doesn't know is never a number.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { CatalogItem } from "../src/lib/core/types";
import { EFFECT_EXCEPTIONS, fullValue, readEffects, type EffectLine } from "../src/lib/core/builds";

// Game data from @wfcd/items, as the demo ships it (demo/README.md).
const demo = JSON.parse(readFileSync(new URL("../demo/dev-bundle.json", import.meta.url), "utf8")) as { catalog: CatalogItem[] };
const upgrades = demo.catalog.filter((c) => c.category === "Mods" || c.category === "Arcanes");
const named = (name: string) => {
  const found = upgrades.find((c) => c.name === name);
  assert.ok(found, `${name} is in the demo item data`);
  return found;
};
const read = (name: string) => readEffects(named(name));
const line = (name: string, words: string) => {
  const found = read(name).find((l) => l.text.includes(words));
  assert.ok(found, `${name} has a line with "${words}"`);
  return found;
};
const textOf = (lines: EffectLine[]) => lines.map((l) => `${l.kind}: ${l.text}`);
const close = (a: number, b: number) => Math.abs(a - b) < 1e-9;

// The text as the game data writes it, split here on its own (not through the reader's helpers).
const RAW_MARKUP = /<\/?[A-Z0-9_]+>/g;
const cleanRaw = (l: string) => l.replace(RAW_MARKUP, "").replace(/[ \t]{2,}/g, " ").trim();
const rawLines = (c: CatalogItem) =>
  (c.maxStats ?? []).flatMap((e) => e.replace(RAW_MARKUP, "").split("\n")).map(cleanRaw).filter((l) => l && l !== "+1 Arcane Revive");
/**
 * The lines the reader should give back, each once: the text's entries less those that only repeat
 * an earlier one (an arcane gives its always-on lines twice), split at line breaks.
 */
const expectedLines = (c: CatalogItem) => {
  const entries = (c.maxStats ?? []).map(cleanRaw).filter(Boolean);
  return entries
    .filter((e, i) => !entries.slice(0, i).some((p) => p.includes(e)))
    .flatMap((e) => e.split("\n").map(cleanRaw))
    .filter((l) => l && l !== "+1 Arcane Revive");
};
const tally = (xs: string[]) => xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>());

// ---------------------------------------------------------------- 1. every line, every mod and arcane

test("every line of every demo mod and arcane comes out as plain, conditional or not counted, and none is dropped", () => {
  assert.ok(upgrades.length > 1000, "the demo item data has its mods and arcanes");
  let lines = 0;
  for (const c of upgrades) {
    const out = readEffects(c);
    for (const l of out) {
      assert.ok(l.kind === "plain" || l.kind === "conditional" || l.kind === "not-counted", `${c.name}: ${l.text}`);
      assert.ok(l.text.length > 0, `${c.name}: a line with no words`);
      if (l.kind === "not-counted") assert.deepEqual(l.values, [], `${c.name}: a line not counted carries no number`);
      else assert.ok(l.values.length > 0, `${c.name}: a counted line carries a number: ${l.text}`);
    }
    for (const raw of rawLines(c)) {
      assert.ok(out.some((l) => l.text.includes(raw)), `${c.name}: "${raw}" is kept`);
      lines++;
    }
    // Nothing invented: each line's words end with a line of the text.
    for (const l of out) assert.ok(rawLines(c).some((raw) => l.text.endsWith(raw)), `${c.name}: "${l.text}" comes from the text`);
  }
  assert.ok(lines > 1000);
});

test("each line of the text comes out exactly once, a trigger line joined to the lines under it", () => {
  for (const c of upgrades) {
    const want = expectedLines(c);
    const wantSet = new Set(want);
    const out = readEffects(c);
    // Each line given back is one line of the text, or a trigger line of the text joined to one.
    const own = out.map((l) => {
      if (wantSet.has(l.text)) return l.text;
      const head = want.find((w) => w.endsWith(":") && l.text.startsWith(`${w} `) && wantSet.has(l.text.slice(w.length + 1)));
      assert.ok(head, `${c.name}: "${l.text}" is a line of the text`);
      return l.text.slice(head.length + 1);
    });
    const got = tally(own);
    for (const [line, n] of tally(want)) {
      const joined = line.endsWith(":") && out.some((l) => l.text.startsWith(`${line} `));
      assert.equal(got.get(line) ?? 0, joined ? 0 : n, `${c.name}: "${line}" comes out ${joined ? "only joined to the lines under it" : `${n} time(s)`}`);
    }
    for (const line of got.keys()) assert.ok(wantSet.has(line), `${c.name}: "${line}"`);
  }
});

test("the demo data's counts: how many lines of each kind", () => {
  const n = { plain: 0, conditional: 0, "not-counted": 0 };
  for (const c of upgrades) for (const l of readEffects(c)) n[l.kind]++;
  // Pinned so a change to the reader shows here as a change in counts, and is looked at.
  assert.deepEqual(n, { plain: 487, conditional: 125, "not-counted": 804 });
  assert.equal(upgrades.filter((c) => readEffects(c).length === 0).length, 76, "mods and arcanes with no text");
  // By item: plain lines only; at least one conditional line; at least one line not counted.
  const reads = upgrades.map((c) => readEffects(c));
  assert.equal(reads.filter((r) => r.length > 0 && r.every((l) => l.kind === "plain")).length, 281);
  assert.equal(reads.filter((r) => r.some((l) => l.kind === "conditional")).length, 122);
  assert.equal(reads.filter((r) => r.some((l) => l.kind === "not-counted")).length, 752);
  assert.equal(reads.flat().filter((l) => l.exception).length, 13, "lines read from the exceptions");
});

// ---------------------------------------------------------------- 2. fails closed: read whole or not at all

/** The numbers in a line's words, after its trigger, with the sign written before them ("-50%": -50). */
const numbersIn = (text: string) =>
  [...text.replace(/^(?:On|While|When) [^:]{1,60}: /, "").matchAll(/(-?)(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)/g)]
    .map((m) => (m[1] ? -1 : 1) * Number(m[2].replace(/,/g, "")))
    .sort((a, b) => a - b);

test("a counted line read from its text uses every number in it, with its sign, and no other", () => {
  for (const c of upgrades) {
    for (const l of readEffects(c)) {
      if (l.kind === "not-counted" || l.exception) continue;
      const got = [...l.values.map((v) => v.value), ...l.values.filter((v) => v.doubledFor).map(() => 2)];
      for (const n of [l.chance, l.stacks, l.seconds]) if (n != null) got.push(n);
      assert.deepEqual(got.sort((a, b) => a - b), numbersIn(l.text), `${c.name}: ${l.text}`);
    }
  }
});

test("every conditional line names what switches it on, and a plain one has nothing that limits it", () => {
  for (const c of upgrades) {
    for (const l of readEffects(c)) {
      if (l.kind === "conditional") assert.ok(l.trigger, `${c.name}: ${l.text}`);
      if (l.kind === "plain") assert.ok(l.trigger == null && l.chance == null && l.stacks == null && l.seconds == null, `${c.name}: ${l.text}`);
    }
  }
});

test("text the reader doesn't know is never a number", () => {
  const of = (...maxStats: string[]) => readEffects({ name: "Made-up Mod", maxStats });
  for (const words of [
    "+40% Widget Speed", // a stat it doesn't know
    "+80% Melee Damage per Status Type affecting the target", // needs a number about the target
    "+90% Ability Strength for your 4th Ability", // the exception is for Precision Intensify only
    "+60% Damage on first shot in Magazine",
    "100% Reload Speed while Aim Gliding", // no sign
    "+3x Final Critical Damage",
    "Increases Ability Strength by 25%.",
    "Reduces the chance an enemy will hear gunfire by 100%.",
    "+30% Ability Strength and +40% Widget Speed", // read whole or not at all
    "x1.3 Damage to Someone",
    "+30% Damage for 4s", // timed, with nothing that says what switches it on
    // Names every object inherits are not in the reader's tables.
    "+30% Constructor",
    "+5 __proto__",
    "+30% Damage to Constructor", // no scope from its last words, so not read whole
    "+30% Fire Rate (x2 for Constructor)",
  ]) {
    const out = of(words);
    assert.equal(out.length, 1, words);
    assert.equal(out[0].kind, "not-counted", words);
    assert.deepEqual(out[0].values, [], words);
    assert.equal(out[0].text, words);
  }
});

test("an item named as a name every object inherits is read without throwing, from its text", () => {
  for (const name of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"]) {
    const out = readEffects({ name, maxStats: ["+30% Ability Strength", "+40% Widget Speed"] });
    assert.deepEqual(out.map((l) => [l.kind, l.exception]), [["plain", undefined], ["not-counted", undefined]], name);
  }
});

test("a trigger line ending its entry with nothing under it: the entries after it are not counted", () => {
  const out = readEffects({ name: "Made-up Mod", maxStats: ["+10% Armor", "On Kill:", "+30% Damage", "+20% Fire Rate\n+5% Multishot"] });
  assert.deepEqual(textOf(out), [
    "plain: +10% Armor",
    "not-counted: On Kill:",
    "not-counted: +30% Damage",
    "not-counted: +20% Fire Rate",
    "not-counted: +5% Multishot",
  ]);
  // Not the shape of any demo item: no demo line is a trigger left with nothing under it.
  for (const c of upgrades) assert.ok(readEffects(c).every((l) => !/^(?:On|While|When) [^:]+:$/.test(l.text)), c.name);
});

test("a trigger with nothing after it, or a colon line it doesn't know, is kept as not counted", () => {
  assert.deepEqual(textOf(readEffects({ name: "Made-up Mod", maxStats: ["On Kill:"] })), ["not-counted: On Kill:"]);
  assert.deepEqual(
    textOf(readEffects({ name: "Made-up Mod", maxStats: ["After a Bullet Jump:\n+30% Ability Strength"] })),
    ["not-counted: After a Bullet Jump:", "not-counted: +30% Ability Strength"],
    "a line after an unknown colon line could be limited by it",
  );
  assert.ok(read("Exodia Contagion").every((l) => l.kind === "not-counted"));
});

test("lines under one trigger whose limits differ are not counted (Split Flights, Combo Fury, a made-up mod)", () => {
  // "On Hit: +100% Multishot" then "-180% Accuracy for 2s. Stacks up to 4x.": the text doesn't say
  // whether the 2s and the stacks are the multishot's too.
  assert.ok(read("Split Flights").every((l) => l.kind === "not-counted"), textOf(read("Split Flights")).join("\n"));
  assert.ok(read("Combo Fury").every((l) => l.kind === "not-counted"), textOf(read("Combo Fury")).join("\n"));
  // Split Flights' "(Non-AOE Bows)" and Combo Fury's last line are unread too, so the limits alone
  // are held by a made-up mod: every line read, only the time differs.
  const apart = readEffects({ name: "Made-up Mod", maxStats: ["On Kill:\n+30% Multishot\n+20% Fire Rate for 10s"] });
  assert.deepEqual(apart.map((l) => l.kind), ["not-counted", "not-counted"]);
  assert.ok(apart.every((l) => l.note?.startsWith("Shares its trigger with other lines whose time, stacks or limits differ")), String(apart.map((l) => l.note)));
  // The same shape with the same limits on every line is counted.
  const both = readEffects({ name: "Made-up Mod", maxStats: ["On Kill:\n+30% Multishot for 10s\n+20% Fire Rate for 10s"] });
  assert.deepEqual(both.map((l) => [l.kind, l.trigger, l.seconds]), [["conditional", "On Kill", 10], ["conditional", "On Kill", 10]]);
  // Combo Fury goes uncounted through its line the reader can't read ("... on Secondary Weapon").
  assert.ok(read("Combo Fury").some((l) => l.text.endsWith("on Secondary Weapon") && l.note === "Not read as a number."));
});

test("two lines under one trigger where only one says \"when Aiming\": both counted, each with its own trigger", () => {
  // The condition after a stat is not one of the limits compared (chance, stacks, time, weapons).
  const out = readEffects({ name: "Made-up Mod", maxStats: ["On Kill:\n+30% Critical Chance when Aiming for 9s\n+20% Fire Rate for 9s"] });
  assert.deepEqual(out.map((l) => [l.kind, l.trigger, l.seconds, l.values[0].stat]), [
    ["conditional", "On Kill, when aiming", 9, "criticalChance"],
    ["conditional", "On Kill", 9, "fireRate"],
  ]);
});

// ---------------------------------------------------------------- 3. plain lines

test("plain lines give their stat and value", () => {
  assert.deepEqual(read("Intensify"), [{ kind: "plain", text: "+30% Ability Strength", values: [{ stat: "abilityStrength", value: 30, unit: "%" }] }]);
  assert.deepEqual(read("Serration"), [{ kind: "plain", text: "+165% Damage", values: [{ stat: "damage", value: 165, unit: "%" }] }]);
  assert.deepEqual(line("Sweeping Serration", "Slash").values, [{ stat: "slash", value: 120, unit: "%" }]);
  const puncture = upgrades.filter((c) => readEffects(c).some((l) => l.text === "+120% Puncture"));
  assert.ok(puncture.length > 0, "a mod with +120% Puncture");
  assert.deepEqual(readEffects(puncture[0]).find((l) => l.text === "+120% Puncture"), { kind: "plain", text: "+120% Puncture", values: [{ stat: "puncture", value: 120, unit: "%" }] });
  assert.deepEqual(read("Blind Rage").map((l) => [l.kind, l.values]), [
    ["plain", [{ stat: "abilityStrength", value: 99, unit: "%" }]],
    ["plain", [{ stat: "abilityEfficiency", value: -55, unit: "%" }]],
  ]);
  assert.deepEqual(read("Transient Fortitude").map((l) => l.values[0].value), [55, -27.5]);
  assert.deepEqual(line("Point Strike", "Critical").values, [{ stat: "criticalChance", value: 150, unit: "%" }]);
  assert.deepEqual(line("Galvanized Steel", "(x2 for Heavy Attacks)").values, [{ stat: "criticalChance", value: 110, unit: "%", doubledFor: "Heavy Attacks" }]);
});

test("an arcane's always-on lines are plain, its trigger's line conditional, and +1 Arcane Revive is no line", () => {
  assert.deepEqual(textOf(read("Primary Merciless")), [
    "conditional: On Kill: +30% Damage for 4s. Stacks up to 12x.",
    "plain: +30% Reload Speed",
  ]);
  assert.deepEqual(textOf(read("Primary Deadhead")), [
    "conditional: On Weak Point Kill: +120% Damage for 24s. Stacks up to 3x.",
    "plain: +30% to Headshot Multiplier",
    "plain: -50% Weapon Recoil",
  ]);
  for (const c of upgrades) assert.ok(readEffects(c).every((l) => !l.text.includes("Arcane Revive")), c.name);
});

// ---------------------------------------------------------------- 4. conditional lines

test("Molt Augmented: +0.24% strength a kill, 250 stacks, +60% at full stacks", () => {
  const [l] = read("Molt Augmented");
  assert.equal(read("Molt Augmented").length, 1);
  assert.equal(l.kind, "conditional");
  assert.equal(l.trigger, "On Kill");
  assert.equal(l.stacks, 250);
  assert.deepEqual(l.values, [{ stat: "abilityStrength", value: 0.24, unit: "%" }]);
  assert.ok(close(fullValue(l, l.values[0]), 60));
});

test("Galvanized Chamber: +80% multishot always, +30% a kill for 20s up to 5 stacks", () => {
  const [plain, cond] = read("Galvanized Chamber");
  assert.deepEqual(plain, { kind: "plain", text: "+80% Multishot", values: [{ stat: "multishot", value: 80, unit: "%" }] });
  assert.equal(cond.kind, "conditional");
  assert.equal(cond.trigger, "On Kill");
  assert.equal(cond.seconds, 20);
  assert.equal(cond.stacks, 5);
  assert.equal(fullValue(cond, cond.values[0]), 150);
});

test("an arcane with stacks: Primary Merciless, +30% damage for 4s up to 12 stacks", () => {
  const [cond] = read("Primary Merciless");
  assert.deepEqual({ ...cond, text: undefined }, { kind: "conditional", text: undefined, trigger: "On Kill", values: [{ stat: "damage", value: 30, unit: "%" }], stacks: 12, seconds: 4 });
  assert.equal(fullValue(cond, cond.values[0]), 360);
});

test("frame effects: the Molt arcanes, Power Ramp, Growing Power, Concentration, Ice Storm, Crepuscular and the armour arcanes", () => {
  const want: [string, string, number, number?][] = [
    // item, stat, value of one stack, stacks
    ["Molt Efficiency", "abilityDuration", 6, 6],
    ["Molt Vigor", "abilityStrength", 45],
    ["Arcane Power Ramp", "abilityStrength", 9, 4],
    ["Growing Power", "abilityStrength", 25],
    ["Arcane Concentration", "abilityDuration", 60],
    ["Arcane Ice Storm", "abilityStrength", 2, 20],
    ["Arcane Crepuscular", "abilityStrength", 30],
    ["Arcane Guardian", "armor", 900],
    ["Arcane Reaper", "armor", 660],
    ["Arcane Ultimatum", "armor", 1200],
    ["Arcane Tanker", "armor", 1200],
  ];
  for (const [name, stat, value, stacks] of want) {
    const conds = read(name).filter((l) => l.kind === "conditional");
    assert.equal(conds.length, 1, `${name}: ${textOf(read(name)).join(" | ")}`);
    const v = conds[0].values.find((x) => x.stat === stat);
    assert.ok(v, `${name} raises ${stat}`);
    assert.equal(v.value, value, name);
    assert.equal(conds[0].stacks, stacks, name);
    assert.ok(conds[0].trigger, name);
  }
  assert.deepEqual(line("Arcane Ice Storm", "Frozen").values.map((v) => v.stat), ["abilityStrength", "abilityDuration"]);
  assert.equal(line("Arcane Guardian", "Armor").chance, 15);
  const archon = read("Archon Intensify");
  assert.deepEqual(archon.map((l) => [l.kind, l.values[0]?.value, l.seconds]), [["plain", 30, undefined], ["conditional", 30, 10]]);
  assert.equal(line("Precision Intensify", "4th").kind, "conditional");
});

test("weapon effects: Galvanized mods, Merciless, Deadhead, Dexterity, Berserker Fury, Spectral Serration, faction mods", () => {
  const want: [string, string, number, number?][] = [
    ["Galvanized Diffusion", "multishot", 30, 4],
    ["Galvanized Hell", "multishot", 30, 4],
    ["Galvanized Steel", "criticalDamage", 30, 4],
    ["Galvanized Elementalist", "statusChance", 30, 4],
    ["Secondary Merciless", "damage", 30, 12],
    ["Primary Deadhead", "damage", 120, 3],
    ["Secondary Dexterity", "damage", 60, 6],
    ["Berserker Fury", "attackSpeed", 35, 2],
    ["Spectral Serration", "damage", 330],
  ];
  for (const [name, stat, value, stacks] of want) {
    const conds = read(name).filter((l) => l.kind === "conditional");
    assert.equal(conds.length, 1, name);
    assert.deepEqual([conds[0].values[0].stat, conds[0].values[0].value, conds[0].stacks], [stat, value, stacks], name);
  }
  const scope = read("Galvanized Scope");
  assert.deepEqual(scope.map((l) => [l.kind, l.trigger, l.values[0].value, l.stacks, l.seconds]), [
    ["conditional", "On Weak Point Hit, when aiming", 120, undefined, 12],
    ["conditional", "On Weak Point Kill, when aiming", 40, 5, 12],
  ]);
  assert.deepEqual(read("Smite Grineer"), [{ kind: "conditional", text: "x1.3 Damage to Grineer", values: [{ stat: "factionDamage", value: 1.3, unit: "x" }], trigger: "Against Grineer" }]);
  assert.equal(line("Primed Bane Of Corpus", "Corpus").values[0].value, 1.55);
  assert.deepEqual([line("Arcane Rise", "Damage").scope, line("Arcane Rise", "Damage").chance], ["Primary weapons", 60]);
});

test("Galvanized Aptitude's per-status line waits for a number about the target", () => {
  const apt = read("Galvanized Aptitude");
  assert.equal(apt[0].kind, "plain");
  assert.equal(apt[1].kind, "not-counted");
});

// ---------------------------------------------------------------- 5. the exceptions

test("every exception names an item and words the demo data has, and is read as the list says", () => {
  for (const [name, entries] of Object.entries(EFFECT_EXCEPTIONS)) {
    const out = read(name);
    for (const e of entries) {
      const got = out.find((l) => l.text === e.words);
      assert.ok(got, `${name}: "${e.words}" is one of its lines`);
      assert.equal(got.exception, true, name);
      assert.equal(got.kind, e.read.kind, name);
      assert.deepEqual(got.values, e.read.values, name);
    }
  }
});

test("effects worked out from another number are not counted, and Power Donation's squad half is not this build's", () => {
  for (const name of ["Arcane Bellicose", "Arcane Expertise", "Arcane Battery", "Primary Overcharge"]) {
    assert.ok(read(name).every((l) => l.kind === "not-counted"), name);
  }
  assert.deepEqual(read("Power Donation").map((l) => [l.kind, l.values[0]?.value]), [["plain", -30], ["not-counted", undefined]]);
});

test("Tau, Bind, Marrow and Rend are read as damage values; a resistance to Tau is not", () => {
  const of = (...maxStats: string[]) => readEffects({ name: "Made-up Mod", maxStats });
  for (const [text, stat] of [["+90% <DT_SENTIENT_COLOR>Tau Damage", "tau"], ["+90% Tau", "tau"], ["+60% Bind", "bind"], ["+60% Marrow", "marrow"], ["+60% Rend", "rend"]] as const) {
    const [l] = of(text);
    assert.equal(l.kind, "plain", text);
    assert.deepEqual(l.values, [{ stat, value: l.values[0].value, unit: "%" }], text);
  }
  assert.equal(of("+90% <DT_SENTIENT_COLOR>Tau Damage")[0].values[0].value, 90);
  assert.equal(of("+11% <DT_SENTIENT_COLOR>Tau Resistance")[0].kind, "not-counted");
});
