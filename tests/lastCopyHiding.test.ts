// The last-copy rule's steps (lastCopyHiding.ts), run with the stand-in market: what is asked of
// warframe.market and in which order, each write to the saved hidden list, and each line the log
// gets. The traces are the ones App.svelte's own code gave before the steps moved out of it.
// market.update and market.myOrders are stand-ins; nothing reaches the network.
import "./support/runes";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { market, defaultMarketSettings } from "../src/lib/backend";
import type { MyOrder } from "../src/lib/core/market";
import type { Model } from "../src/lib/core/model";
import type { HiddenForWhisper } from "../src/lib/core/lastCopy";
import { LastCopyHiding } from "../src/lib/lastCopyHiding";

globalThis.fetch = (() => {
  throw new Error("no network in tests");
}) as never;
const { mkt } = await import("../src/lib/marketStore.svelte");
const { buildModel } = await import("../src/lib/core/model");

const T0 = 1_800_000_000_000;
const MIN = 60_000;
let clock = T0;
const realNow = Date.now;
Date.now = () => clock;
after(() => {
  Date.now = realNow;
});
const flush = () => new Promise((r) => setTimeout(r, 0));

const items = [
  { id: "it", slug: "serration", gameRef: "/M/Serration", name: "Serration", maxRank: 10, subtypes: null, tags: ["mod"] },
  { id: "khra", slug: "khra", gameRef: "/Lotus/Upgrades/Mods/Immortal/ImmortalEightMod", name: "Khra", maxRank: 3, subtypes: null, tags: ["mod"] },
];
/** An inventory read at `at` holding five unranked Serration (three spare) and four Khra (all kept). */
function readAt(at: number): Model {
  const row = (item_id: string, name: string, category: string, quantity: number, mastered = false) => ({ item_id, name, category, quantity, mastered, image_name: null, rank: null, max_rank: null });
  return buildModel({
    observed_at: Math.floor(at / 1000),
    inventory: [row("/M/Serration", "Serration", "mod", 5), row("/Lotus/Upgrades/Mods/Immortal/ImmortalEightMod", "Khra", "mod", 4), row("/W/Braton", "Braton", "weapon", 1, true)],
    catalog: [
      { uniqueName: "/M/Serration", name: "Serration", category: "Mods", maxRank: 10 },
      { uniqueName: "/Lotus/Upgrades/Mods/Immortal/ImmortalEightMod", name: "Khra", category: "Mods", maxRank: 3 },
      { uniqueName: "/W/Braton", name: "Braton", category: "Primary", masterable: true },
    ],
    relics: [],
    prices: { prices: { Serration: 12, Khra: 9 }, trade_rate: { Serration: [5, 0, ""], Khra: [40, 0, ""] } },
  } as never);
}
const listing = (id: string, itemId = "it", extra: Partial<MyOrder> = {}): MyOrder => ({ id, itemId, type: "sell", platinum: 20, quantity: 1, rank: 0, subtype: null, visible: true, updatedAt: null, ...extra });
const linked = { linked: true, backing: "keyring", profile: { id: "me", ingameName: "Me", platform: "pc", crossplay: true }, error: null } as never;

type LastCopy = { optIn: boolean; minutes: number; hidden: HiddenForWhisper[] };
const ids = (h: HiddenForWhisper[]) => h.map((x) => `${x.id}@${(x.at - T0) / 1000}`).join(",");

/**
 * A fresh run: settings whose `lastCopy.hidden` records each write, the stand-in market recording
 * each request (`refuse` says which warframe.market refuses; `gate`, when given, holds the first
 * request until opened), and the log's lines.
 */
function setup(lastCopy: LastCopy, refuse: (id: string) => boolean = () => false, gate = false) {
  const trace: string[] = [];
  const saved = (v: LastCopy): LastCopy => {
    let hidden = v.hidden;
    const o = { optIn: v.optIn, minutes: v.minutes } as LastCopy;
    Object.defineProperty(o, "hidden", {
      enumerable: true,
      get: () => hidden,
      set: (x: HiddenForWhisper[]) => {
        trace.push(`write hidden [${ids(x)}]`);
        hidden = x;
      },
    });
    return o;
  };
  const settings = { market: { ...defaultMarketSettings(), lastCopy: saved(lastCopy) } };
  clock = T0;
  mkt.account = linked;
  mkt.items = items as never;
  mkt.rules = settings.market;
  mkt.model = readAt(T0 - MIN);
  mkt.log = [];
  const note = Object.getPrototypeOf(mkt).note;
  mkt.note = function (text: string, tone?: "info" | "warn", quiet?: boolean) {
    trace.push(`note ${tone ?? "info"}: ${text}`);
    return note.call(this, text, tone, quiet);
  };
  let open: (() => void) | null = null;
  let held = gate;
  market.update = (async (id: string, c: { visible?: boolean }) => {
    trace.push(`update ${id} visible=${c.visible}`);
    if (held) {
      held = false;
      await new Promise<void>((r) => (open = r));
    }
    if (refuse(id)) throw new Error("refused");
  }) as never;
  market.myOrders = (async () => {
    trace.push("myOrders");
    return mkt.orders;
  }) as never;
  const rule = new LastCopyHiding(mkt, () => settings.market.lastCopy);
  return { trace, settings, saved, rule, open: () => open!() };
}
after(() => {
  delete (mkt as { note?: unknown }).note;
  mkt.model = null;
  mkt.rules = null;
  mkt.orders = [];
});

const STILL_ONE = "Each comes back only if an inventory read newer than the whisper still has its copy. In Full mode, while Warframe runs, Sync asks TennoScope for a read now. To show one sooner, use the listing's Shown switch on Orders (never-sell and the minimum still count, and the copies you can spare when your inventory has been read)";
const KHRA_KEPT = "note warn: Didn't list Khra R0: Requiem mods are all kept: which lich weapons you have left isn't known (4 held, 0 spare)";

test("one whisper: each last copy shown is hidden in turn and recorded as warframe.market takes it, then one read and one line", async () => {
  const { trace, rule } = setup({ optIn: true, minutes: 10, hidden: [] });
  // "c" has two copies, "d" is hidden already, "e" is a buy order: none of them is asked.
  mkt.orders = [listing("a"), listing("b", "khra"), listing("c", "it", { quantity: 2 }), listing("d", "it", { visible: false }), listing("e", "it", { type: "buy" })];
  await rule.hide(["Buyer"]);
  assert.deepEqual(trace, [
    "update a visible=false",
    "write hidden [a@0]",
    "update b visible=false",
    "write hidden [a@0,b@0]",
    "myOrders",
    "note info: Private chat with Buyer: hid 2 last-copy listings (Serration, Khra) for 10 min, back after that if a newer inventory read still has it",
  ]);
  assert.deepEqual(mkt.orders.map((o) => `${o.id}:${o.visible}`), ["a:false", "b:false", "c:true", "d:false"]);
});

test("off, or not signed in: a whisper asks nothing and writes nothing", async () => {
  const { trace, settings, rule } = setup({ optIn: false, minutes: 10, hidden: [] });
  mkt.orders = [listing("a")];
  await rule.hide(["Buyer"]);
  settings.market.lastCopy.optIn = true;
  mkt.account = { linked: false, backing: "keyring", profile: null, error: null } as never;
  await rule.hide(["Buyer"]);
  assert.deepEqual(trace, []);
});

test("two listings of one item: both hidden, and when due each is shown again only as far as the copies allow", async () => {
  const { trace, rule } = setup({ optIn: true, minutes: 10, hidden: [] });
  mkt.orders = [listing("r0", "it", { rank: 0 }), listing("r10", "it", { rank: 10 }), listing("x", "unknown")];
  await rule.hide(["Buyer", "Other"]);
  clock = T0 + 11 * MIN;
  mkt.model = readAt(T0 + 5 * MIN);
  await rule.showDue();
  assert.deepEqual(trace, [
    "update r0 visible=false",
    "write hidden [r0@0]",
    "update r10 visible=false",
    "write hidden [r0@0,r10@0]",
    "update x visible=false",
    "write hidden [r0@0,r10@0,x@0]",
    "myOrders",
    "note info: Private chats with Buyer, Other: hid 3 last-copy listings (Serration, Serration, a listing) for 10 min, back after that if a newer inventory read still has it",
    "update r0 visible=true",
    "note warn: Didn't list Serration R10: Your best copy and one to give away are kept (0 held, 0 spare)",
    "myOrders",
    // The two not shown stay on the list, their wait started again.
    "write hidden [r10@660,x@660]",
    "note info: Shown again, not sold in 10 min: Serration",
  ]);
});

test("a listing already on the list keeps its time; one already hidden isn't asked; nothing left to hide asks nothing", async () => {
  const { trace, rule } = setup({ optIn: true, minutes: 10, hidden: [{ id: "a", at: T0 - 5 * MIN }, { id: "s", at: T0 - 5 * MIN }] });
  // "a" is still hidden; "s" is on the list but shown again since.
  mkt.orders = [listing("a", "it", { visible: false }), listing("s"), listing("b", "khra")];
  await rule.hide(["Buyer"]);
  await rule.hide(["Buyer"]);
  assert.deepEqual(trace, [
    "update s visible=false",
    "write hidden [a@-300,s@-300]",
    "update b visible=false",
    "write hidden [a@-300,s@-300,b@0]",
    "myOrders",
    "note info: Private chat with Buyer: hid 2 last-copy listings (Serration, Khra) for 10 min, back after that if a newer inventory read still has it",
  ]);
});

test("a failure in the middle: the refused one isn't recorded and the rest go on, hiding and showing alike", async () => {
  const { trace, settings, rule } = setup({ optIn: true, minutes: 10, hidden: [] }, (id) => id === "b");
  mkt.orders = [listing("a"), listing("b"), listing("c", "khra")];
  await rule.hide(["Buyer"]);
  mkt.orders = [listing("a", "it", { visible: false }), listing("b", "it", { visible: false }), listing("c", "khra", { visible: false })];
  settings.market.lastCopy.hidden = [...settings.market.lastCopy.hidden, { id: "b", at: T0 }];
  clock = T0 + 12 * MIN;
  mkt.model = readAt(T0 + 6 * MIN);
  await rule.showDue();
  assert.deepEqual(trace, [
    "update a visible=false",
    "write hidden [a@0]",
    "update b visible=false",
    "note warn: Serration: couldn't hide it (refused)",
    "update c visible=false",
    "write hidden [a@0,c@0]",
    "myOrders",
    "note info: Private chat with Buyer: hid 2 last-copy listings (Serration, Khra) for 10 min, back after that if a newer inventory read still has it",
    "write hidden [a@0,c@0,b@0]",
    "update a visible=true",
    KHRA_KEPT,
    "update b visible=true",
    "note warn: Serration: couldn't show it (refused)",
    "myOrders",
    "write hidden [c@720,b@720]",
    "note info: Shown again, not sold in 10 min: Serration",
  ]);
});

test("showing again when due: kept until the wait is over and a newer read holds the copy, said once while it waits, and all of it back once turned off", async () => {
  const { trace, settings, rule } = setup({ optIn: true, minutes: 10, hidden: [] });
  mkt.orders = [listing("a"), listing("b", "khra"), listing("g")];
  await rule.hide(["Buyer"]);
  // Not signed in: nothing.
  clock = T0 + 5 * MIN;
  mkt.account = { linked: false, backing: "keyring", profile: null, error: null } as never;
  await rule.showDue();
  mkt.account = linked;
  // The wait isn't over: kept, nothing said.
  await rule.showDue();
  // Over, but the newest read is older than the whisper: said once, kept.
  clock = T0 + 11 * MIN;
  await rule.showDue();
  await rule.showDue();
  // "g" sold meanwhile: dropped from the list without a request.
  mkt.orders = mkt.orders.filter((o) => o.id !== "g");
  await rule.showDue();
  // A newer read: shown again, but for the Khra the keep rules hold.
  mkt.model = readAt(T0 + 8 * MIN);
  clock = T0 + 12 * MIN;
  await rule.showDue();
  await rule.showDue();
  // Turned off: what it hid comes back now, still only against a read taken since.
  settings.market.lastCopy.optIn = false;
  clock = T0 + 13 * MIN;
  mkt.orders = [...mkt.orders, listing("h", "it", { visible: false })];
  settings.market.lastCopy.hidden = [...settings.market.lastCopy.hidden, { id: "h", at: T0 + 12.5 * MIN }];
  await rule.showDue();
  mkt.model = readAt(T0 + 13 * MIN);
  await rule.showDue();
  assert.deepEqual(trace, [
    "update a visible=false",
    "write hidden [a@0]",
    "update b visible=false",
    "write hidden [a@0,b@0]",
    "update g visible=false",
    "write hidden [a@0,b@0,g@0]",
    "myOrders",
    "note info: Private chat with Buyer: hid 3 last-copy listings (Serration, Khra, Serration) for 10 min, back after that if a newer inventory read still has it",
    `note info: Still hidden: Serration, Khra, Serration. ${STILL_ONE}`,
    "write hidden [a@0,b@0]",
    "update a visible=true",
    KHRA_KEPT,
    "myOrders",
    "write hidden [b@720]",
    "note info: Shown again, not sold in 10 min: Serration",
    "write hidden [b@720,h@750]",
    `note info: Still hidden: Khra, Serration. ${STILL_ONE}`,
    KHRA_KEPT,
    "update h visible=true",
    "myOrders",
    "write hidden [b@780]",
    "note info: Shown again: Serration",
  ]);
});

test("while one is being shown, a whisper's new hide stays on the list and one the player changed by hand isn't put back", async () => {
  const { trace, settings, rule, open } = setup({ optIn: true, minutes: 10, hidden: [{ id: "a", at: T0 }, { id: "b", at: T0 }, { id: "c", at: T0 }] }, (id) => id === "b", true);
  mkt.orders = [listing("a", "it", { visible: false }), listing("b", "it", { visible: false }), listing("c", "khra", { visible: false }), listing("n", "unknown")];
  clock = T0 + 11 * MIN;
  mkt.model = readAt(T0 + 5 * MIN);
  const showing = rule.showDue();
  await flush();
  settings.market.lastCopy.hidden = [...settings.market.lastCopy.hidden.filter((h) => h.id !== "c"), { id: "n", at: clock }];
  open();
  await showing;
  assert.deepEqual(trace, [
    "update a visible=true",
    "write hidden [a@0,b@0,n@660]",
    "update b visible=true",
    "note warn: Serration: couldn't show it (refused)",
    KHRA_KEPT,
    "myOrders",
    "write hidden [n@660,b@660]",
    "note info: Shown again, not sold in 10 min: Serration",
  ]);
});

test("settings loaded again during a hide: the rest is recorded in the settings as they are now", async () => {
  const { trace, settings, saved, rule, open } = setup({ optIn: true, minutes: 7, hidden: [] }, () => false, true);
  mkt.orders = [listing("a"), listing("b")];
  const hiding = rule.hide(["Buyer"]);
  await flush();
  settings.market = { ...settings.market, lastCopy: saved({ optIn: true, minutes: 9, hidden: [{ id: "z", at: T0 - 1000 }] }) };
  trace.push("settings loaded");
  open();
  await hiding;
  assert.deepEqual(trace, [
    "update a visible=false",
    "settings loaded",
    "write hidden [z@-1,a@0]",
    "update b visible=false",
    "write hidden [z@-1,a@0,b@0]",
    "myOrders",
    // The line names the minutes as they were when the whisper came.
    "note info: Private chat with Buyer: hid 2 last-copy listings (Serration, Serration) for 7 min, back after that if a newer inventory read still has it",
  ]);
});

// The time the hiding uses is the one Orders shows (hideMinutesOf): a typed 2.5 is 3 minutes in
// both, and an emptied, zeroed or negative field is the default in both.
test("the hiding waits the minutes Orders shows: 2.5 typed is 3, an emptied field the default", async () => {
  const { hideMinutesOf, DEFAULT_HIDE_MINUTES } = await import("../src/lib/core/lastCopy");
  for (const typed of [2.5, null, 0, -4]) {
    const shown = hideMinutesOf(typed);
    const { trace, rule } = setup({ optIn: true, minutes: typed as number, hidden: [] });
    mkt.orders = [listing("a")];
    await rule.hide(["Buyer"]);
    assert.ok(trace.includes(`note info: Private chat with Buyer: hid Serration for ${shown} min, back after that if a newer inventory read still has it`), `${typed}: ${trace.join(" | ")}`);
    // A read newer than the whisper: only the wait holds it.
    mkt.model = readAt(T0 + MIN / 2);
    clock = T0 + shown * MIN - MIN / 4;
    await rule.showDue();
    assert.ok(!trace.includes("update a visible=true"), `${typed}: kept until ${shown} min`);
    clock = T0 + shown * MIN + 1;
    await rule.showDue();
    assert.ok(trace.includes("update a visible=true"), `${typed}: back after ${shown} min`);
  }
  assert.equal(hideMinutesOf(2.5), 3);
  assert.equal(hideMinutesOf(null), DEFAULT_HIDE_MINUTES);
});
