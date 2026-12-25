// The Fissures section's walk-throughs: Current fissure, Relics and Planner.

import type { Walkthrough } from "./types";
import { guideOf } from "./guide";

const holder = (part: string) => `.pane.shown :has(> [data-help="${part}"])`;
/** The squad's relics' heading row: the heading and its "?". */
const RELHEAD = ".pane.shown .hmark:has(> h2.relhead)";

const MISSION: Walkthrough = {
  id: "mission",
  app: "mission",
  title: "Current fissure",
  guide: guideOf("mission"),
  does: [
    { text: "Shows each reward's platinum and ducat value", icon: "platinum" },
    { text: "Marks parts for gear you haven't built or mastered", icon: "mastered" },
    { text: "Marks the reward that completes a set", icon: "prime-plate" },
    { text: "Scores each card by your weights and says which to take" },
  ],
  pages: [
    {
      title: "Which reward to take",
      lines: [
        "The one to take glows, marked Take this; none if an unknown price could change it.",
        "Each card: its plat and ducats, and marks for gear you need and sets it completes.",
        "Copy for squad chat puts the cards and their prices on your clipboard.",
      ],
      shot: {
        open: "mission",
        part: ".pane.shown section.screen",
        marks: [
          { at: ".pane.shown section.screen article.rc.best", is: "n", n: 1, from: "corner" },
          { at: ".pane.shown section.screen article.rc:first-child", is: "n", n: 2, from: "corner" },
          { at: ".pane.shown section.screen .screen-foot .cb", is: "n", n: 3, from: "corner" },
        ],
      },
    },
    {
      title: "Everything the relics can drop",
      lines: ["Every reward the squad's relics can drop: how many you hold, its plat and ducats.", "Need marks a part for gear you haven't built yet.", "Cards not read? The whole list comes first, best pick on top, with a search."],
      shot: {
        open: "mission",
        part: ".pane.shown .pool-head, .pane.shown table.pool:not(.history) thead, .pane.shown table.pool:not(.history) tbody tr:nth-child(-n+3)",
        marks: [{ at: ".pane.shown table.pool:not(.history) tbody tr:first-child", is: "outline" }],
      },
    },
    {
      title: "The squad's relics",
      lines: ["The relics the squad brought, as the mission loads.", "With four, whether they're a 4×4: one relic at one refinement, or which ones are off.", "Once the round is over, the fissures open now come first; an old list says so."],
      shot: {
        open: "mission",
        steps: [{ click: ".pane.shown h2.relhead button" }],
        // The heading and the first two relics: the rest are more of the same.
        part: `${RELHEAD}, ${RELHEAD} + .reveal section.cards > :nth-child(-n+2)`,
        marks: [{ at: `${RELHEAD} + .reveal section.cards > :first-child`, is: "outline" }],
      },
    },
    {
      title: "This session",
      lines: ["The missions so far, and what their rewards come to in platinum and ducats.", "How many went toward gear you haven't built, and your Void Traces against the cap."],
      shot: {
        open: "mission",
        part: `${holder("mission.session")}, .pane.shown p.sum, .pane.shown table.pool.history thead, .pane.shown table.pool.history tbody tr:nth-child(-n+2)`,
        marks: [{ at: ".pane.shown p.sum", is: "outline" }],
      },
    },
  ],
  good: { text: "Each card is scored; how much plat, unmastered gear, ducats and sets count is yours to set in Settings, Fissures." },
  covers: { "mission.screen": 1, "mission.band": 1, "mission.empty": 1, "mission.pool": 2, "mission.relics": 3, "mission.session": 4 },
};

const RELICS: Walkthrough = {
  id: "relics",
  app: "relics",
  title: "Relics",
  guide: guideOf("relics"),
  does: [
    { text: "Lists your relics by era, and how many are radiant", icon: "relic-axi-intact" },
    { text: "Shows what one crack is worth, intact and radiant", icon: "platinum" },
    { text: "Shows the parts you need in each relic, with their chance" },
    { text: "Shows Void Traces against the cap, and open fissures by era", icon: "void-traces" },
  ],
  pages: [
    {
      title: "Your relics, era by era",
      lines: [
        "Each era: relics you hold and how many are radiant. Click one to show only those.",
        "Void Traces against the cap, 100 + 50 a Mastery Rank, and the Radiants they make.",
      ],
      shot: {
        open: "relics",
        part: ".pane.shown .hero.helped, .pane.shown section.band.helped",
        marks: [
          { at: ".pane.shown section.plate button.era:first-child", is: "n", n: 1, from: "corner" },
          { at: ".pane.shown section.plate .meter", is: "n", n: 2, from: "corner" },
        ],
      },
    },
    {
      title: "Eras with fissures open",
      lines: ["Click an era to see what you can crack in its fissures right now.", "Each says how many fissures of that era are open."],
      shot: {
        open: "relics",
        part: ".pane.shown .era-head, .pane.shown .era-head + *",
        marks: [{ at: ".pane.shown .era-head + * > :nth-child(2)", is: "outline" }],
      },
    },
    {
      title: "Filter, solo or radshare",
      lines: ["Show: all, vaulted, farmable, or the ones Varzia sells.", "Squad: solo or radshare, one setting shared with the Planner and Home."],
      shot: {
        open: "relics",
        part: holder("relics.filters"),
        marks: [
          { at: `${holder("relics.filters")} [role=radiogroup]:nth-of-type(1)`, is: "n", n: 1, from: "corner" },
          { at: `${holder("relics.filters")} [role=radiogroup][aria-label='Squad']`, is: "n", n: 2, from: "corner" },
        ],
      },
    },
    {
      title: "Which relic for a part",
      lines: [
        "Type a part: cards name it first, with its chance from your best copy.",
        "Parts you need are named too, with a gold dot.",
        "You can sort by that chance.",
        "None of yours drop it? The relics that do are listed, and where each comes from.",
      ],
      shot: {
        open: "relics",
        steps: [{ fill: ".pane.shown input[type=search]", text: "gauss prime" }, { wait: 900 }],
        part: ".pane.shown .cards.swap .grid > .slot:first-child > article.card",
        marks: [
          { at: ".pane.shown .cards.swap .grid > .slot:first-child .pg .pl", is: "n", n: 1, from: "left" },
        ],
      },
    },
    {
      title: "What one crack is worth",
      lines: [
        "Intact and Radiant: the average plat one crack brings.",
        "Each reward counts at its price, or its ducats at your rate when that's more.",
        "A relic with an unpriced Prime part shows none.",
      ],
      shot: {
        open: "relics",
        steps: [{ fill: ".pane.shown input[type=search]", text: "" }, { wait: 900 }],
        part: ".pane.shown .cards.swap .grid > .slot:first-child > article.card",
        marks: [],
      },
    },
  ],
  covers: { "relics.plate": 1, "relics.band": 1, "relics.eras": 2, "relics.filters": 3, "relics.list": 4, "relics.unheld": 4, "relics.sheet": 5, "relics.unknown": 5 },
};

const PLANNER: Walkthrough = {
  id: "planner",
  app: "planner",
  title: "Planner",
  guide: guideOf("planner"),
  does: [
    { text: "Lists sets close to done and the relics that finish them", icon: "prime-plate" },
    { text: "Ranks relics by what a crack adds toward sets" },
    { text: "Shows where your Void Traces gain the most", icon: "void-traces" },
  ],
  pages: [
    {
      title: "Complete sets or make radiant",
      lines: ["Sets close to done, the ones a part away, and the relics that help.", "Complete sets, or Make radiant: where your Void Traces gain the most."],
      shot: {
        open: "planner",
        part: ".pane.shown section.band.helped, .pane.shown .modes",
        marks: [
          { at: ".pane.shown section.band.helped", is: "n", n: 1, from: "corner" },
          { at: ".pane.shown .modes", is: "n", n: 2, from: "corner" },
        ],
      },
    },
    {
      title: "Which relics to crack",
      lines: ["Pick how far from done a set may be.", "Sets / crack: a crack's worth toward finishing sets, not the Relics page's plat."],
      shot: {
        open: "planner",
        part: `${holder("planner.filters")}, .pane.shown .view.swap:not(.off) table thead, .pane.shown .view.swap:not(.off) table tbody tr:nth-child(-n+2)`,
        marks: [
          { at: `${holder("planner.filters")} select`, is: "n", n: 1, from: "corner" },
          { at: ".pane.shown .view.swap:not(.off) table thead th:nth-child(5)", is: "n", n: 2, from: "corner" },
        ],
      },
    },
    {
      title: "One part away",
      lines: ["One part from a complete set, and a relic you hold drops it.", "Further down: close, but none of your relics drop the missing part."],
      shot: {
        open: "planner",
        part: `${holder("planner.last")}, ${holder("planner.last")} + *`,
        marks: [{ at: `${holder("planner.last")} + *`, is: "outline" }],
      },
    },
  ],
  covers: { "planner.plate": 1, "planner.band": 1, "planner.modes": 1, "planner.filters": 2, "planner.last": 3, "planner.uncovered": 3 },
};

export const FISSURES: Walkthrough[] = [MISSION, RELICS, PLANNER];
