// What is sent to warframe.market at a start whose saved settings couldn't be read (a damaged file
// moved aside, or a file that can't be read at all): the never-sell list, the copies to keep, the
// lowest prices and the saved builds then count as none. Apply automatically sends nothing, and
// Sell spares, Reprice, the listing form, a price typed on Orders, hidden listings shown and riven
// auctions send nothing until the player, told so, goes ahead. A start with readable settings,
// or with none yet, sends as ever. The app's side is a stand-in `invoke` and every warframe.market
// call is replaced: the settings are made up, and nothing reaches the disk or the network.
//
// The tests run in this order on purpose: backend.ts keeps "couldn't be read" for the rest of the
// start, so the file that can't be read comes last.
import "./support/runes";
import { test, beforeEach, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { MarketSettings } from "../src/lib/backend";
import type { MarketItem, MyOrder } from "../src/lib/core/market";

globalThis.fetch = (() => {
  throw new Error("test: no network");
}) as never;
/** What load_settings answers; an Error is thrown. */
let file: unknown = null;
(globalThis as { window?: unknown }).window = {
  addEventListener: () => {},
  removeEventListener: () => {},
  __TAURI_INTERNALS__: {
    invoke: async (cmd: string) => {
      if (cmd !== "load_settings") return null;
      if (file instanceof Error) throw file;
      return file;
    },
  },
};
const backend = await import("../src/lib/backend");
const { market, loadSettings } = backend;
const { mkt } = await import("../src/lib/marketStore.svelte");
const { rivens } = await import("../src/lib/rivenStore.svelte");
const { buildModel } = await import("../src/lib/core/model");
const bulk = await import("../src/lib/core/bulk");
const { saveTroubleWords } = await import("../src/lib/core/gettingIn");
const { autoIntro } = await import("../src/lib/core/setupWizard");

const item: MarketItem = { id: "alpha", slug: "example_alpha", gameRef: "/Example/Mods/Alpha", name: "Example Alpha", maxRank: 5, subtypes: null, tags: ["mod"] };
const me = { id: "me", ingameName: "ExamplePlayer", platform: "pc", crossplay: true };
const spares = (count = 5) =>
  buildModel({
    observed_at: Math.floor(Date.now() / 1000) - 60,
    inventory: [
      { item_id: item.gameRef, name: item.name, category: "mod", quantity: count, mastered: false, image_name: null, rank: null, max_rank: null },
      { item_id: "/Example/Weapon", name: "Example Rifle", category: "weapon", quantity: 1, mastered: true, image_name: null, rank: null, max_rank: null },
    ],
    catalog: [
      { uniqueName: item.gameRef, name: item.name, category: "Mods", maxRank: 5 },
      { uniqueName: "/Example/Weapon", name: "Example Rifle", category: "Primary", masterable: true },
    ],
    relics: [],
    prices: { prices: { [item.name]: 20 }, trade_rate: { [item.name]: [5, 0, ""] } },
  } as never);
const listed = (platinum: number): MyOrder => ({ id: "a", itemId: "alpha", type: "sell", platinum, quantity: 1, rank: 0, subtype: null, visible: true, updatedAt: null });
const seller = (i: number) => ({ id: `b${i}`, type: "sell", platinum: 20, quantity: 1, rank: 0, subtype: null, visible: true, user: { id: `u${i}`, ingameName: `Tenno_${i}`, status: "ingame", platform: "pc", crossplay: true } });

/** Every write to the stand-in warframe.market, in order. */
let writes: string[] = [];
let mine: MyOrder[] = [];
beforeEach(() => {
  writes = [];
  mine = [];
  market.items = async () => [item];
  market.myOrders = async () => mine.map((o) => ({ ...o }));
  market.book = (async () => [0, 1, 2].map(seller)) as never;
  market.create = (async (c: { itemId: string; platinum: number; quantity: number }) => {
    writes.push(`create ${c.itemId} ${c.quantity}x${c.platinum}`);
    return { ...listed(c.platinum), id: "new", quantity: c.quantity };
  }) as never;
  market.update = (async (id: string, c: { platinum?: number; quantity?: number; visible?: boolean }) => {
    writes.push(c.visible != null ? `${c.visible ? "show" : "hide"} ${id}` : c.platinum != null ? `update ${id} ${c.platinum}` : `quantity ${id} ${c.quantity}`);
    mine = mine.map((o) => (o.id === id ? { ...o, ...c } : o));
  }) as never;
  market.myAuctions = async () => [];
  market.createAuction = (async (a: { buyout_price: number }) => void writes.push(`auction ${a.buyout_price}`)) as never;
  market.updateAuction = (async (id: string, c: { buyout_price: number }) => void writes.push(`auction ${id} ${c.buyout_price}`)) as never;
  market.closeAuction = (async (id: string) => void writes.push(`close ${id}`)) as never;
  Object.assign(rivens as unknown as object, { mine: [], mineAt: null, mineSentAt: null, unchecked: false, sending: [], notFound: [], mineAsked: null });
  market.remove = (async (id: string) => void writes.push(`remove ${id}`)) as never;
  Object.assign(mkt, { items: [], orders: [], books: {}, log: [], op: null, pass: null, error: null, bulk: null, applying: null, draft: null, draftError: null, model: null, rules: null, advice: null, fullMode: null });
  // Each case is a start of its own: said once in each.
  (mkt as unknown as { unreadTold: boolean }).unreadTold = false;
  mkt.account = { linked: true, backing: "keyring", profile: me, error: null } as never;
});

/** Loads the settings as this start's app answers; the tries for an unreadable file run out on the mocked clock. */
async function load(t: TestContext, answer: unknown) {
  file = answer;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const loading = loadSettings();
  for (let i = 0; i < 5; i++) {
    for (let k = 0; k < 30; k++) await Promise.resolve();
    t.mock.timers.tick(1000);
  }
  const s = await loading;
  t.mock.timers.reset();
  return s;
}

const NEVER = { market: { minPrice: 1, floors: { "alpha|0|": 35 }, spares: { version: 2, neverSell: [{ id: "alpha", name: "Example Alpha" }] } } };
const readable = (settings: unknown = NEVER) => ({ settings, page: 1, fresh: false });
const DAMAGED = { settings: null, page: 1, fresh: false, movedAside: "settings.json.broken-1793814960" };
const UNREADABLE = new Error("couldn't read settings.json: Permission denied (os error 13)");

/** One pass on the timer with Apply automatically switched on, over a listing priced above the market. */
async function timed(s: MarketSettings) {
  s.auto = true;
  mine = [listed(25)];
  mkt.rules = s;
  await mkt.reprice(spares(), s, s.auto, true);
  return writes.splice(0);
}
const plan = async (s: Awaited<ReturnType<typeof loadSettings>>) => {
  mine = [];
  mkt.orders = [];
  mkt.rules = s.market;
  assert.equal(await mkt.planBulk(spares(), s.market, s.advice), true, mkt.error ?? "");
};
/** Reprice by hand, over a listing priced above the market that a check showed first. */
async function byHand(s: MarketSettings, goAhead?: boolean) {
  mine = [listed(25)];
  mkt.rules = s;
  mkt.books = {};
  await mkt.reprice(spares(), s, false);
  assert.deepEqual(writes, [], "a check sends nothing");
  const r = await mkt.reprice(spares(), s, true, false, goAhead);
  return { r, sent: writes.splice(0) };
}
/** The listing form, opened on the item, 1 copy at 20p, and pressed; `up` is listed already. */
async function form(s: MarketSettings, goAhead?: boolean, up: MyOrder[] = []) {
  mine = up;
  mkt.orders = up.map((o) => ({ ...o }));
  mkt.rules = s;
  mkt.model = spares();
  await mkt.startListing(spares(), item.name, { quantity: 1 });
  mkt.draft!.platinum = 20;
  await mkt.submitDraft(goAhead);
  return writes.splice(0);
}
/** Orders with one listing up, as warframe.market has it. */
function orders(s: MarketSettings, o: Partial<MyOrder> = {}) {
  mine = [{ ...listed(25), ...o }];
  mkt.items = [item];
  mkt.orders = mine.map((x) => ({ ...x }));
  mkt.rules = s;
  mkt.model = spares();
  mkt.error = null;
  return mkt.orders[0];
}
/** Every press that shows hidden listings: the two over the table, and a row's own switch. */
const SHOWS: [string, (s: MarketSettings, goAhead?: boolean) => Promise<unknown>][] = [
  ["Make hidden listings visible", (s, goAhead) => (orders(s, { visible: false }), mkt.showHidden(mkt.orders, undefined, goAhead))],
  [
    "show those hidden under a price",
    async (s, goAhead) => {
      orders(s);
      await mkt.hideUnderPrice(30);
      assert.deepEqual(writes.splice(0), ["hide a"], "hiding never waits for an answer");
      return mkt.showHiddenUnder(undefined, goAhead);
    },
  ],
  ["the row's switch", (s, goAhead) => mkt.update(orders(s, { visible: false }), { visible: true }, goAhead)],
];
const riven = { type: "riven", weapon_url_name: "braton", name: "visi-critatis", attributes: [], re_rolls: 0, mastery_level: 8, mod_rank: 0, polarity: "madurai" } as never;
const auction = { id: "x", weapon: "braton", name: "visi-critatis", starting: 100, buyout: 100, minRep: 0, note: "", private: false, visible: true, closed: false } as never;
const said = () => mkt.log.map((l) => l.text);

async function sendsLikeEver(t: TestContext, answer: unknown) {
  const s = await load(t, answer);
  await plan(s);
  const r = await mkt.applyBulk(spares(), s.market, s.advice);
  assert.equal(r?.outcome, "done");
  assert.deepEqual(writes.splice(0), ["create alpha 3x20"]);
  assert.deepEqual(await timed(s.market), ["update a 20"]);
  const { r: pass, sent } = await byHand(s.market);
  assert.deepEqual(sent, ["update a 20"]);
  assert.equal(pass?.unread, undefined);
  assert.deepEqual(await form(s.market), ["create alpha 1x20"]);
  assert.equal(await mkt.update(orders(s.market), { platinum: 20 }), true, mkt.error ?? "");
  assert.deepEqual(writes.splice(0), ["update a 20"]);
  for (const [name, show] of SHOWS) {
    await show(s.market);
    assert.deepEqual(writes.splice(0), ["show a"], name);
  }
  await rivens.sell(riven, 100, 100);
  await rivens.reprice(auction, 90);
  assert.deepEqual(writes.splice(0), ["auction 100", "auction x 90"]);
}

async function held(t: TestContext, answer: unknown) {
  const s = await load(t, answer);
  assert.equal(s.market.auto, false, "Apply automatically starts off");
  assert.deepEqual(s.market.spares.neverSell, [], "the never-sell list isn't known");
  assert.deepEqual(s.market.floors, {});

  await t.test("Apply automatically, switched on since, sends nothing and says why once", async () => {
    assert.deepEqual(await timed(s.market), []);
    mkt.books = {};
    assert.deepEqual(await timed(s.market), []);
    assert.equal(said().filter((x) => x === bulk.heldPricesWords(backend.settingsNotRead()!)).length, 1, said().join(" / "));
  });

  await t.test("Sell spares sends nothing before the player goes ahead, then sends the plan", async () => {
    await plan(s);
    const shown = mkt.bulk;
    const r = await mkt.applyBulk(spares(), s.market, s.advice);
    assert.deepEqual(writes, [], "nothing sent");
    assert.deepEqual(r, { sent: 0, failed: 0, outcome: "unread" });
    assert.equal(mkt.bulk, shown, "the plan stays up");
    assert.equal((await mkt.applyBulk(spares(), s.market, s.advice, true))?.outcome, "done");
    assert.deepEqual(writes, ["create alpha 3x20"]);
  });

  await t.test("Reprice by hand sends nothing before the player goes ahead, then sends the prices shown", async () => {
    const first = await byHand(s.market);
    assert.deepEqual(first.sent, []);
    assert.equal(first.r?.unread, true, "told apart from a pass that found nothing to change");
    assert.equal(mkt.pass, null);
    const second = await byHand(s.market, true);
    assert.deepEqual(second.sent, ["update a 20"]);
    assert.equal(second.r?.changed, 1);
    assert.deepEqual((await byHand(s.market)).sent, [], "each press asks again");
  });

  await t.test("the listing form sends nothing before the player goes ahead, and says why", async () => {
    assert.deepEqual(await form(s.market), []);
    const words = bulk.unreadListingWords(backend.settingsNotRead()!);
    assert.equal(mkt.draftError, words);
    assert.ok(mkt.draft, "the form stays open");
    assert.deepEqual(await form(s.market, true), ["create alpha 1x20"]);
    // Copies added to a listing already up, and its price set, the same.
    assert.deepEqual(await form(s.market, false, [listed(25)]), []);
    assert.equal(mkt.draftError, words);
    assert.deepEqual(await form(s.market, true, [listed(25)]), ["update a 20"]);
  });

  await t.test("a price or more copies typed on Orders send nothing before the player goes ahead, and say why", async () => {
    for (const [change, sent] of [[{ platinum: 20 }, "update a 20"], [{ quantity: 2 }, "quantity a 2"]] as const) {
      assert.equal(await mkt.update(orders(s.market), change), false);
      assert.deepEqual(writes, []);
      assert.equal(mkt.error, bulk.unreadListingWords(backend.settingsNotRead()!));
      assert.equal(await mkt.update(orders(s.market), change, true), true, mkt.error ?? "");
      assert.deepEqual(writes.splice(0), [sent]);
    }
  });

  await t.test("what lists less goes as ever: fewer copies, a listing hidden, an auction taken down", async () => {
    assert.equal(await mkt.update(orders(s.market, { quantity: 3 }), { quantity: 1 }), true);
    assert.equal(await mkt.update(orders(s.market), { visible: false }), true);
    await rivens.close(auction);
    assert.deepEqual(writes, ["quantity a 1", "hide a", "close x"]);
  });

  await t.test("no press shows a hidden listing before the player goes ahead", async () => {
    for (const [name, show] of SHOWS) {
      await show(s.market);
      assert.deepEqual(writes, [], name);
      await show(s.market, true);
      assert.deepEqual(writes.splice(0), ["show a"], name);
    }
  });

  await t.test("a riven auction isn't put up or repriced before the player goes ahead", async () => {
    let reads = 0;
    market.myAuctions = async () => (reads++, []);
    const words = { message: bulk.unreadAuctionWords(backend.settingsNotRead()!) };
    await assert.rejects(rivens.sell(riven, 100, 100), words);
    await assert.rejects(rivens.reprice(auction, 90), words);
    assert.deepEqual(writes, []);
    assert.equal(reads, 0);
    await rivens.sell(riven, 100, 100, "", 0, [], {}, true);
    await rivens.reprice(auction, 90, true);
    assert.deepEqual(writes, ["auction 100", "auction x 90"]);
  });
}

test("a start with readable settings goes by them: the never-sell item is in no plan and not listed by the form", async (t) => {
  const s = await load(t, readable());
  assert.equal(backend.settingsNotRead(), null);
  await plan(s);
  await mkt.applyBulk(spares(), s.market, s.advice);
  assert.deepEqual(writes, []);
  assert.deepEqual(await form(s.market), []);
});

test("readable settings with nothing held back, and a new install, send as ever", async (t) => {
  await t.test("readable", (u) => sendsLikeEver(u, readable({ market: { minPrice: 10 } })));
  await t.test("no file yet", (u) => sendsLikeEver(u, { settings: null, page: 1, fresh: true }));
});

test("a damaged file, moved aside", (t) => held(t, DAMAGED));

test("a damaged file whose new name isn't known", (t) => held(t, { settings: null, page: 1, fresh: false }));

test("the start after a damaged file sends as ever, its banner dismissed or not", async (t) => {
  await t.test("not dismissed", (u) => sendsLikeEver(u, readable({ movedAside: DAMAGED.movedAside, market: { minPrice: 10 } })));
  await t.test("dismissed", (u) => sendsLikeEver(u, readable({ movedAside: null, market: { minPrice: 10 } })));
});

test("Sell spares' words: what isn't known, and what brings it back in each case", () => {
  for (const how of ["unreadable", "damaged"] as const) {
    const w = bulk.unreadRulesWords(how);
    for (const x of ["never-sell list", "copies to keep", "lowest prices", "listings left alone", "saved builds"]) assert.ok(w.includes(x), `${how}: ${x}`);
    assert.match(w, /couldn't read your saved settings/);
  }
  // A damaged file that can't be moved aside counts as unreadable too: a restart only tries.
  assert.match(bulk.unreadRulesWords("unreadable"), /A restart tries to read them again, but may not bring them back\.$/);
  assert.doesNotMatch(bulk.unreadRulesWords("damaged"), /restart/i, "a restart doesn't bring a damaged file back");
  assert.match(bulk.unreadRulesWords("damaged"), /set them again/);
});

test("Apply automatically's words while it is held: only checks, and what a restart does in each case", () => {
  for (const how of ["unreadable", "damaged"] as const) assert.match(bulk.heldPricesWords(how), /^Apply automatically only checks prices at this start and sends nothing: /);
  assert.match(bulk.heldPricesWords("unreadable"), /A restart tries to read them again, but may not bring them back$/);
  assert.match(bulk.heldPricesWords("damaged"), /floors and the listings you left alone are gone.* Set them again before you restart MyOrbiter: from the next start on, it sends prices by what is set then$/);
});

test("Reprice's and the listing form's words: what isn't known, and what brings it back in each case", () => {
  for (const how of ["unreadable", "damaged"] as const) {
    const reprice = bulk.unreadRepriceWords(how);
    for (const x of ["lowest prices", "listings left alone"]) assert.ok(reprice.includes(x), `${how}: ${x}`);
    const form = bulk.unreadListingWords(how);
    for (const x of ["never-sell list", "copies to keep", "lowest prices", "saved builds"]) assert.ok(form.includes(x), `${how}: ${x}`);
    for (const w of [reprice, form]) {
      assert.match(w, /^MyOrbiter couldn't read your saved settings at this start/);
      if (how === "unreadable") assert.match(w, /A restart tries to read them again, but may not bring them back\.$/);
      else {
        assert.doesNotMatch(w, /restart/i);
        assert.match(w, /set them again before you/);
      }
    }
  }
});

test("a riven auction's words claim no saved rule was lost for it, and say what a restart does", () => {
  for (const how of ["unreadable", "damaged"] as const) {
    const w = bulk.unreadAuctionWords(how);
    assert.match(w, /^MyOrbiter couldn't read your saved settings at this start/);
    assert.match(w, /never checks a riven auction against the never-sell list or the lowest prices/);
  }
  assert.match(bulk.unreadAuctionWords("unreadable"), /A restart tries to read them again, but may not bring them back\.$/);
  assert.match(bulk.unreadAuctionWords("damaged"), /Nothing is read back from the damaged file\.$/);
  assert.match(bulk.unreadListingWords("damaged", true), /among these may be something you meant to keep, or a price under your lowest\./);
});

test("both pages with riven auctions ask before a send, and only the answer goes ahead", () => {
  const orders = readFileSync("src/lib/tabs/Orders.svelte", "utf8");
  assert.match(orders, /f\.ask = !!settingsNotRead\(\) && !goAhead;\s*if \(f\.ask\) return;[\s\S]*?await rivens\.reprice\(a, buyout, goAhead\);/);
  assert.equal(orders.match(/saveAuctionPrice\(a, true\)/g)?.length, 1);
  const page = readFileSync("src/lib/tabs/Rivens.svelte", "utf8");
  assert.match(page, /if \(settingsNotRead\(\) && !goAhead\) \{\s*f\.error = null;\s*f\.ask = true;\s*return;\s*\}[\s\S]*?await rivens\.sell\([^;]*, goAhead\);/);
  assert.match(page, /f\.ask = !!settingsNotRead\(\) && !goAhead;\s*if \(f\.ask\) return;[\s\S]*?await rivens\.reprice\(a, buyout, goAhead\);/);
  assert.equal(page.match(/list\(r, true\)/g)?.length, 1);
  assert.equal(page.match(/savePrice\(up, true\)/g)?.length, 1);
  assert.equal(page.match(/<SendAnyway words=\{unreadAuctionWords\(notRead\)\}/g)?.length, 2);
});

test("Apply automatically's words while it is held and switched off don't read as if it were on", () => {
  for (const how of ["unreadable", "damaged"] as const) {
    const off = bulk.heldPricesWords(how, false);
    assert.match(off, /^If you turn on Apply automatically, it only checks prices at this start and sends nothing: /);
    assert.equal(bulk.heldPricesWords(how, true), bulk.heldPricesWords(how));
  }
  assert.match(bulk.heldPricesWords("damaged", false), /from the next start on, while it's on, it sends prices by what is set then$/);
});

test("Orders asks before Reprice sends, Try again included", () => {
  const orders = readFileSync("src/lib/tabs/Orders.svelte", "utf8");
  assert.match(orders, /function pressReprice\(\) \{\s*if \(!settingsNotRead\(\)\) repriceNow\(\);\s*else if \(pending\) askReprice = true;\s*else checkPrices\(\);\s*\}/);
  assert.match(orders, /disabled=\{!!mkt\.busy \|\| !pending\} onclick=\{pressReprice\}/);
  const now = /function repriceNow\(goAhead = false\) \{[\s\S]*?\n  \}/.exec(orders)?.[0] ?? "";
  assert.match(now, /mkt\.reprice\(model, settings, true, false, goAhead\)/);
  assert.match(now, /if \(r\.unread\) throw failed\("Nothing sent", unreadRepriceWords\(/);
  assert.equal(now.match(/throw failed\(/g)?.length, 3);
  assert.equal(now.match(/, pressReprice\);/g)?.length, 3, "Try again asks too");
  assert.equal(orders.match(/repriceNow\(true\)/g)?.length, 1, "only the answer goes ahead");
  assert.match(orders, /\{unreadRepriceWords\(held\)\}/);
});

test("the listing form asks before it sends, by the button and by Enter", () => {
  const form = readFileSync("src/lib/ui/ListDialog.svelte", "utf8");
  assert.match(form, /function press\(\) \{\s*if \(rankFirst\(\)\) return;\s*if \(settingsNotRead\(\)\) askedFor = d;\s*else void mkt\.submitDraft\(\);\s*\}/);
  assert.match(form, /if \(ready\) press\(\);/);
  assert.match(form, /disabled=\{!ready\} onclick=\{press\}/);
  assert.equal(form.match(/submitDraft\(true\)/g)?.length, 1, "only the answer goes ahead");
  assert.match(form, /\{unreadListingWords\(held\)\}/);
});

test("while prices are held, the sidebar, Orders and the listing form don't say they are being changed", () => {
  const read = (f: string) => readFileSync(f, "utf8");
  const app = read("src/App.svelte");
  assert.match(app, /const pricesHeld = \$derived\.by\(\(\) => \(void settings, settingsNotRead\(\)\)\);/);
  assert.match(app, /title: !auto \? "Apply automatically is off \(Orders\)" : pricesHeld \? heldPricesWords\(pricesHeld\) : "Apply automatically is on: your listings follow the market price"/);
  assert.match(app, /auto \? \(pricesHeld && mkt\.pass !== "Repricing" \? " · checks only" : ` · repricing/, "a Reprice by hand isn't a check");
  assert.match(app, /\{#if pricesHeld\}<span class="live dim" title=\{heldPricesWords\(pricesHeld\)\}><\/span>\{:else\}<span class="live dim" title="Apply automatically is on: /);
  const orders = read("src/lib/tabs/Orders.svelte");
  assert.match(orders, /const held = \$derived\.by\(\(\) => \(void settings, settingsNotRead\(\)\)\);/);
  assert.match(orders, /settings\.auto && !held \? `apply \$\{everyWords\(settings\.every\)\}` : settings\.auto \|\| settings\.autoCheck \? `check /);
  assert.match(orders, /label="Apply automatically" title=\{held \? heldPricesWords\(held, settings\.auto\) : autoApplyLine\(console\)\}/);
  assert.match(orders, /\{#if held\}<p class="small why">\{heldPricesWords\(held, settings\.auto\)\}\.<\/p>\{:else\}<p class="dim small why">\{autoApplyShort\(console\)\}/);
  assert.match(orders, /\$\{held \? "; MyOrbiter changes no price by itself at this start: your saved settings couldn't be read" : settings\.auto \? ", and MyOrbiter changes it by itself too/);
  const form = read("src/lib/ui/ListDialog.svelte");
  assert.match(form, /const held = \$derived\.by\(\(\) => \(void market, settingsNotRead\(\)\)\);/);
  // What reprices is named in one place, and it is never Apply automatically while prices are held.
  assert.match(form, /const reprice = \$derived\(market\?\.auto && !held && timedHold !== "unplaced" \? "Apply automatically" : "Reprice on Orders"\);/);
  assert.doesNotMatch(form.slice(form.lastIndexOf("</script>")), /Apply automatically/, "the form's own text names it nowhere else");
  // Its line on how a sale goes speaks of no price changing by itself.
  const foot = form.match(/<p class="dim small foot">[^<]*<\/p>/)?.[0] ?? "";
  assert.match(foot, /buyers message you in the game/);
  assert.doesNotMatch(foot, /Reprice|Apply automatically/);
});

test("while prices are held, Settings and the setup don't say they are sent", () => {
  const held = /const held = \$derived\.by\(\(\) => \(void settings, settingsNotRead\(\)\)\);/;
  const sheet = readFileSync("src/lib/SettingsSheet.svelte", "utf8");
  assert.match(sheet, held);
  assert.match(sheet, /\(Apply automatically\)">\s*Off unless you turn it on\. \{#if held\}\{heldPricesWords\(held, settings\.market\.auto\)\}\.\{:else\}While [\s\S]*?\{GREY_AREA\}\.\{\/if\}\s*<\/Switch>/);
  const setup = readFileSync("src/lib/SetupWizard.svelte", "utf8");
  assert.match(setup, held);
  assert.match(setup, /name="setup\.auto-reprice" title=\{held \? heldPricesWords\(held, settings\.market\.auto\) : autoApplyLine\(console\)\}[^\n]*>\{#if held\}Off unless you turn it on\. \{heldPricesWords\(held, settings\.market\.auto\)\}\.\{:else\}\{autoApplyShort\(console\)\}\{\/if\}<\/Switch>/);
  assert.match(setup, /\{autoIntro\(console, held != null\)\}/);
  for (const console of [true, false]) {
    assert.match(autoIntro(console, true), /Apply automatically,? (which )?only checks prices at this start/);
    assert.doesNotMatch(autoIntro(console, true), /changes your prices/);
    assert.doesNotMatch(autoIntro(console), /at this start/);
  }
});

test("the banner, Orders and Sell spares say the same about a restart after a file that can't be read", () => {
  const line = "A restart tries to read them again, but may not bring them back";
  for (const w of [saveTroubleWords({ unreadable: true, cause: "Permission denied (os error 13)" }), bulk.unreadRulesWords("unreadable"), bulk.heldPricesWords("unreadable")]) assert.ok(w.includes(line), w);
});

test("Sell spares' page shows those words, and Apply asks before it sends", () => {
  const page = readFileSync("src/lib/tabs/Spares.svelte", "utf8");
  assert.match(page, /const notRead = \$derived\.by\(\(\) => \(void settings, settingsNotRead\(\)\)\);/);
  assert.match(page, /\{#if notRead\}<p class="small warn" role="note">\{unreadRulesWords\(notRead\)\}<\/p>\{\/if\}/);
  assert.match(page, /onclick=\{\(\) => \(settingsNotRead\(\) \? \(asking = true\) : apply\(\)\)\}/);
  assert.match(page, /mkt\.applyBulk\(model, settings, advice, goAhead\)/);
  assert.match(page, /if \(r\.outcome === "unread"\) throw new JobError\("Nothing sent", unreadRulesWords\(settingsNotRead\(\) \?\? "unreadable"\)\);/, "the store's refusal is always said");
});

test("a file that can't be read", (t) => held(t, UNREADABLE));
