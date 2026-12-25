import { test } from "node:test";
import assert from "node:assert/strict";
import { bountyBoards, fissureCounts, fissuresByEra } from "../src/lib/core/board";
import type { Fissure } from "../src/lib/core/types";

const NOW = Date.parse("2026-10-31T20:00:00Z");
const f = (id: string, tier: string, extra: Partial<Fissure> = {}): Fissure => ({ id, node: "Everest (Earth)", missionType: "Excavation", enemy: "Grineer", tier, tierNum: 1, isStorm: false, isHard: false, expiry: "2026-10-31T21:00:00Z", ...extra });

test("fissures: every open one, by kind and era, soonest to close first", () => {
  const fs = [
    f("a", "Meso", { expiry: "2026-10-31T21:30:00Z" }),
    f("b", "Lith"),
    f("c", "Meso", { expiry: "2026-10-31T20:30:00Z" }),
    f("d", "Lith", { isHard: true }),
    f("e", "Neo", { isStorm: true }),
    f("old", "Axi", { expiry: "2026-10-31T19:00:00Z" }),
  ];
  assert.deepEqual(fissureCounts(fs, NOW), { normal: 3, steel: 1, storm: 1 });
  const normal = fissuresByEra(fs, "normal", NOW);
  assert.deepEqual(normal.map((e) => [e.era, e.list.map((x) => x.id)]), [["Lith", ["b"]], ["Meso", ["c", "a"]]], "no empty eras, and the closed Axi is gone");
  assert.deepEqual(fissuresByEra(fs, "steel", NOW).map((e) => e.era), ["Lith"]);
});

test("fissures: a tier the game adds (kept by its key, numbered 0) is shown after the known eras, not left out", () => {
  const fs = [f("new", "VoidT9", { tierNum: 0 }), f("b", "Lith"), f("o", "Omnia")];
  assert.deepEqual(fissuresByEra(fs, "normal", NOW).map((e) => [e.era, e.list.map((x) => x.id)]), [["Lith", ["b"]], ["Omnia", ["o"]], ["VoidT9", ["new"]]]);
  assert.deepEqual(fissureCounts(fs, NOW), { normal: 3, steel: 0, storm: 0 });
});

test("fissures: quick missions (Capture, Exterminate, Rescue, Sabotage) first within an era", async () => {
  const { isQuickMission } = await import("../src/lib/core/board");
  assert.deepEqual(["Capture", "Extermination", "Exterminate", "Rescue", "Sabotage", "Spy", "Survival", "Defense", "Mobile Defense"].map(isQuickMission), [true, true, true, true, true, false, false, false, false]);
  const fs = [
    f("surv", "Axi", { missionType: "Survival", expiry: "2026-10-31T20:10:00Z" }),
    f("cap", "Axi", { missionType: "Capture", expiry: "2026-10-31T21:50:00Z" }),
    f("ext", "Axi", { missionType: "Extermination", expiry: "2026-10-31T21:00:00Z" }),
    f("def", "Axi", { missionType: "Defense", expiry: "2026-10-31T20:40:00Z" }),
  ];
  assert.deepEqual(fissuresByEra(fs, "normal", NOW)[0].list.map((x) => x.id), ["ext", "cap", "surv", "def"], "quick ones first, then soonest to close");
});

test("bounties: listed ones carry their rewards, the headline is what you need or the rarest", () => {
  const boards = bountyBoards(
    [
      {
        syndicate: "Ostrons",
        expiry: "2026-10-31T22:40:00Z",
        jobs: [
          {
            type: "Search and Rescue",
            enemyLevels: [20, 40],
            standingStages: [640, 640, 640, 940],
            minMR: 2,
            rewardPoolDrops: [
              { item: "200 Endo", rarity: "Uncommon", chance: 29.31 },
              { item: "Madurai Lens", rarity: "Uncommon", chance: 13.79 },
              { item: "Madurai Lens", rarity: "Rare", chance: 9.04 },
              { item: "Gara Neuroptics Blueprint", rarity: "Rare", chance: 9.04 },
              { item: "Augur Accord", rarity: "Rare", chance: 6 },
            ],
          },
        ],
      },
      { syndicate: "The Holdfasts", expiry: "2026-10-31T22:40:00Z", jobs: [] },
    ],
    [{ place: "zariman", level: "50 - 55", rewards: [{ name: "500 Endo", chance: 17.39, rarity: "Uncommon" }, { name: "Entrati Lanthorn", chance: 4.35, rarity: "Rare" }] }],
  );
  assert.deepEqual(boards.map((b) => b.key), ["cetus", "zariman"]);
  const job = boards[0].jobs[0];
  assert.equal(job.levels, "20–40");
  assert.equal(job.standing, 2860);
  assert.deepEqual(job.rewards.map((r) => r.name), ["Augur Accord", "Gara Neuroptics Blueprint", "Madurai Lens", "200 Endo"], "rarest first, each once at its best chance");
  assert.equal(job.rewards.find((r) => r.name === "Madurai Lens")!.chance, 13.79);
  assert.equal(job.headline!.name, "Augur Accord");
  const needGara = bountyBoards([{ syndicate: "Ostrons", expiry: "x", jobs: [{ rewardPoolDrops: [{ item: "Augur Accord", chance: 6 }, { item: "Gara Neuroptics Blueprint", chance: 9 }] }] }], null, (n) => n.startsWith("Gara"));
  assert.deepEqual([needGara[0].jobs[0].headline!.name, needGara[0].jobs[0].wanted], ["Gara Neuroptics Blueprint", true]);
  const z = boards[1];
  assert.equal(z.rotating, true);
  assert.equal(z.jobs[0].headline!.name, "Entrati Lanthorn", "endo is never the headline");
  assert.equal(z.expiry, "2026-10-31T22:40:00Z");
});

test("bounties read from the game's worldstate take their rewards from the level's drop table", () => {
  const boards = bountyBoards(
    [{ syndicate: "Solaris United", expiry: "2026-11-01T03:40:45.687Z", jobs: [{ type: "Falling Star", enemyLevels: [10, 30], standingStages: [600, 600], minMR: 1 }, { type: "Bounty", enemyLevels: [70, 90] }] }],
    [
      { place: "fortuna", level: "10 - 30", rewards: [{ name: "1000 Credits", chance: 30, rarity: "Common" }, { name: "Gyromag Systems", chance: 6.67, rarity: "Rare" }] },
      { place: "zariman", level: "10 - 30", rewards: [{ name: "Not this one", chance: 1, rarity: "Rare" }] },
    ],
  );
  assert.deepEqual(boards.map((b) => b.key), ["fortuna", "zariman"]);
  const [star, unknown] = boards[0].jobs;
  assert.deepEqual(star.rewards.map((r) => r.name), ["Gyromag Systems", "1000 Credits"]);
  assert.equal(star.headline?.name, "Gyromag Systems");
  assert.equal(star.standing, 1200);
  assert.deepEqual(unknown.rewards, [], "a level with no table pays nothing named");
  const [vault] = bountyBoards(
    [{ syndicate: "Entrati", expiry: "x", jobs: [{ type: "Isolation Vault Chamber B", enemyLevels: [30, 40], isVault: true }] }],
    [
      { place: "necralisk", level: "30 - 40", rewards: [{ name: "Core Samples' pay", chance: 5, rarity: "Rare" }] },
      { place: "vault", level: "30 - 40", rewards: [{ name: "Fass Residue", chance: 20, rarity: "Common" }] },
    ],
  )[0].jobs;
  assert.deepEqual(vault.rewards.map((r) => r.name), ["Fass Residue"], "a vault pays from the vault's table");
  // The rotation's own table, named by the letter in the job's reward path.
  const tables = [
    { place: "cetus" as const, level: "5 - 15", rotation: "A", rewards: [{ name: "Pressure Point", chance: 20, rarity: "Uncommon" }] },
    { place: "cetus" as const, level: "5 - 15", rotation: "C", rewards: [{ name: "Vitality", chance: 20, rarity: "Uncommon" }] },
    { place: "zariman" as const, level: "50 - 55", rotation: "A", rewards: [{ name: "Aya", chance: 8, rarity: "Rare" }] },
    { place: "zariman" as const, level: "50 - 55", rotation: "C", rewards: [{ name: "Entrati Lanthorn", chance: 4, rarity: "Rare" }] },
  ];
  const [cetus, zariman] = bountyBoards([{ syndicate: "Ostrons", expiry: "x", jobs: [{ enemyLevels: [5, 15], uniqueName: "/Lotus/Types/Game/MissionDecks/EidolonJobMissionRewards/TierATableCRewards" }, { enemyLevels: [5, 15] }] }], tables);
  assert.deepEqual(cetus.jobs[0].rewards.map((r) => r.name), ["Vitality"], "table C only");
  assert.deepEqual(cetus.jobs[1].rewards.map((r) => r.name).sort(), ["Pressure Point", "Vitality"], "no letter: all of the level's tables");
  assert.equal(zariman.jobs.length, 1, "one row a level where the missions rotate");
  assert.deepEqual(zariman.jobs[0].rewards.map((r) => r.name), ["Entrati Lanthorn", "Aya"]);
});

test("bounties: a syndicate not known yet has a board under its own name, last, with its rewards said as unknown", () => {
  const job = { type: "Bounty", enemyLevels: [70, 75], standingStages: [10, 20] };
  const boards = bountyBoards(
    [
      // The API lists the next rotation beside this one: the board is the one running.
      { syndicate: "BrandNewSyndicate", expiry: "2026-11-01T06:00:00Z", jobs: [job, job] },
      { syndicate: "BrandNewSyndicate", expiry: "2026-11-01T03:30:00Z", jobs: [job] },
      { syndicate: "QuietSyndicate", expiry: "2026-11-01T03:30:00Z", jobs: [] },
      { syndicate: "Some Traders", expiry: "2026-11-01T03:30:00Z", jobs: [{ ...job, rewardPool: ["Example Mod"] }] },
      { syndicate: "Cavia", expiry: "2026-11-01T03:30:00Z", jobs: [job] },
      { syndicate: "Ostrons", expiry: "2026-11-01T03:30:00Z", jobs: [job] },
    ],
    [{ place: "cetus", level: "70 - 75", rewards: [{ name: "Example Arcane", chance: 5, rarity: "Rare" }] }],
  );
  assert.deepEqual(boards.map((b) => [b.label, b.jobs.length]), [["Cetus", 1], ["Brand New", 1], ["Some Traders", 1]]);
  const [, fresh, traders] = boards;
  assert.deepEqual([fresh.where, fresh.expiry, fresh.rotating], ["", "2026-11-01T03:30:00Z", false]);
  assert.deepEqual([fresh.jobs[0].name, fresh.jobs[0].levels, fresh.jobs[0].standing], ["Bounty", "70–75", 30]);
  assert.deepEqual([fresh.jobs[0].rewards, fresh.jobs[0].headline], [[], null], "another place's table at the same level is not its rewards");
  assert.equal(traders.jobs[0].headline!.name, "Example Mod", "rewards the world state itself names are shown");
  assert.equal(new Set(boards.map((b) => b.key)).size, 3);
});
