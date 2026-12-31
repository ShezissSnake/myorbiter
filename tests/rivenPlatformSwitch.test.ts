// A change of platform (Settings → Platform) while a riven auction is being closed, repriced or put
// up (rivenStore.svelte.ts): each stays with the account and platform it began on. The stand-in
// warframe.market below keeps each platform's auctions apart and notes the platform each change
// reached it on; a read answers with the list of the platform in use as it was sent. Made-up rivens;
// nothing reaches the network.
import "./support/runes";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { market, type Platform } from "../src/lib/backend";
import { parseMyAuctions, type AuctionItem, type MyAuction } from "../src/lib/core/rivens";

globalThis.fetch = (() => {
  throw new Error("no network in tests");
}) as never;
const { rivens } = await import("../src/lib/rivenStore.svelte");
const { mkt } = await import("../src/lib/marketStore.svelte");
const real = { ...market };

const TIMED_OUT = "Couldn't reach warframe.market (timed out)";
const item: AuctionItem = {
  type: "riven", weapon_url_name: "braton", name: "visi-critatis", re_rolls: 2, mastery_level: 8, mod_rank: 0, polarity: "madurai",
  attributes: [
    { url_name: "critical_chance", value: 150.5, positive: true },
    { url_name: "damage_vs_grineer", value: -40.2, positive: false },
  ],
};
type Raw = { id: string; starting_price: number; buyout_price: number; visible: boolean; closed: boolean; note_raw: string; minimal_reputation: number; item: AuctionItem };
const raw = (id: string): Raw => ({ id, starting_price: 100, buyout_price: 100, visible: true, closed: false, note_raw: "", minimal_reputation: 0, item: { ...item } });

/** The stand-in: what each platform holds, and every change with the platform it reached the site on. */
const site = {
  on: "pc" as Platform,
  auctions: {} as Partial<Record<Platform, Raw[]>>,
  sent: [] as string[],
  /** Called as a request leaves; what it returns is waited for before the answer. */
  hold: null as ((what: string) => Promise<void> | void) | null,
  /** Changes that get no answer in time ("close", "create"), and whether the site made them all the same. */
  lost: new Set<string>(),
  madeAnyway: false,
};
const held = () => {
  let go = () => {};
  const p = new Promise<void>((r) => (go = r));
  return { p, go };
};
const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
};
/** The auction a close is for, while a read still has it open. */
const still = (id: string) => (list: MyAuction[]) => list.find((a) => a.id === id && !a.closed) ?? null;
/** What a call came to: its answer, or the reason it threw. */
const outcome = (p: Promise<unknown>) => p.then((v) => `answered: ${v ?? "done"}`, (e) => `threw: ${(e as Error).message}`);

beforeEach(async () => {
  Object.assign(market, real);
  site.hold = null;
  site.lost.clear();
  site.madeAnyway = false;
  market.setPlatform = (async (p: Platform) => {
    await site.hold?.("platform");
    site.on = p;
  }) as never;
  market.myAuctions = async () => {
    const on = site.on;
    await site.hold?.("auctions");
    return (site.auctions[on] ?? []).map((a) => ({ ...a }));
  };
  market.closeAuction = async (id: string) => {
    const on = site.on;
    site.sent.push(`close ${id} on ${on}`);
    await site.hold?.("close");
    const done = () => (site.auctions[on] ?? []).forEach((a) => a.id === id && (a.closed = true));
    if (!site.lost.has("close")) return done();
    if (site.madeAnyway) done();
    throw new Error(TIMED_OUT);
  };
  market.updateAuction = (async (id: string, change: { buyout_price: number }) => {
    const on = site.on;
    site.sent.push(`reprice ${id} to ${change.buyout_price} on ${on}`);
    (site.auctions[on] ?? []).forEach((a) => a.id === id && (a.buyout_price = change.buyout_price));
  }) as never;
  market.createAuction = (async () => {
    const on = site.on;
    site.sent.push(`create on ${on}`);
    await site.hold?.("create");
    const done = () => (site.auctions[on] ??= []).push(raw(`new-${on}`));
    if (!site.lost.has("create")) return done();
    if (site.madeAnyway) done();
    throw new Error(TIMED_OUT);
  }) as never;
  // Back on PC, with nothing kept from the test before.
  await mkt.usePlatform("pc");
  site.on = "pc";
  site.auctions = {};
  site.sent = [];
  rivens.forgetMine();
  Object.assign(rivens as unknown as object, { unchecked: false, sending: [], notFound: [], changing: 0 });
});

/** A close for a riven sold in game whose read is out, on PC, when a switch to Xbox begins; `through`: the switch ends before the read answers. */
async function closeAcross(through: boolean) {
  site.auctions = { pc: [raw("a1")], xbox: [] };
  const read = held();
  const move = held();
  site.hold = (what) => (what === "auctions" ? read.p : what === "platform" && !through ? move.p : undefined);
  const close = rivens.closeIfStill("a1", still("a1"));
  await settle();
  const change = mkt.usePlatform("xbox");
  await settle();
  // The read sent on PC answers now, with PC's list.
  read.go();
  try {
    assert.equal(await outcome(close), "answered: unread");
    assert.deepEqual(site.sent, [], "no close goes out");
  } finally {
    move.go();
    await change;
  }
  assert.equal(site.auctions.pc?.[0].closed, false);
}

test("a close for a riven sold in game, whose read was answered after a platform switch, sends nothing", async () => {
  await closeAcross(true);
});

test("a close for a riven sold in game, whose read was answered while a platform switch that began after it is under way, sends nothing", async () => {
  await closeAcross(false);
});

test("a close for a riven sold in game, asked for while a platform switch is under way, sends nothing", async () => {
  site.auctions = { pc: [raw("a1")], xbox: [] };
  const move = held();
  site.hold = (what) => (what === "platform" ? move.p : undefined);
  const change = mkt.usePlatform("xbox");
  await settle();
  try {
    // The read is answered at once, with the list of whichever platform the site is on by then.
    assert.equal(await outcome(rivens.closeIfStill("a1", still("a1"))), "answered: unread");
    assert.deepEqual(site.sent, [], "no close goes out");
  } finally {
    move.go();
    await change;
  }
  // Once the switch is through and back, the same close goes out, on PC.
  await mkt.usePlatform("pc");
  site.hold = null;
  assert.equal(await outcome(rivens.closeIfStill("a1", still("a1"))), "answered: closed");
  assert.deepEqual(site.sent, ["close a1 on pc"]);
});

test("a close that got no answer isn't counted as closed because the new platform's list lacks the auction", async () => {
  site.auctions = { pc: [raw("a1")], xbox: [] };
  site.lost.add("close");
  const out = held();
  site.hold = (what) => (what === "close" ? out.p : undefined);
  const close = rivens.closeIfStill("a1", still("a1"));
  await settle();
  assert.deepEqual(site.sent, ["close a1 on pc"]);
  // The platform changes while the close is out; the look after it reads Xbox's auctions.
  await mkt.usePlatform("xbox");
  out.go();
  assert.match(await outcome(close), /^threw: .*timed out/);
  assert.equal(site.auctions.pc?.[0].closed, false, "it is still open on PC");
  // Without a switch, a look that no longer has it open still counts as closed.
  await mkt.usePlatform("pc");
  site.madeAnyway = true;
  site.hold = null;
  assert.equal(await outcome(rivens.closeIfStill("a1", still("a1"))), "answered: closed");
});

test("a new buyout and a Take down send nothing while a platform switch is under way", async () => {
  site.auctions = { pc: [raw("a1")], xbox: [raw("b1")] };
  const [a] = parseMyAuctions(site.auctions.pc);
  const move = held();
  site.hold = (what) => (what === "platform" ? move.p : undefined);
  const change = mkt.usePlatform("xbox");
  await settle();
  try {
    assert.match(await outcome(rivens.reprice(a, 90)), /^threw: .*being changed.*nothing was sent/);
    assert.match(await outcome(rivens.close(a)), /^threw: .*being changed.*nothing was sent/);
    assert.deepEqual(site.sent, []);
  } finally {
    move.go();
    await change;
  }
  assert.deepEqual([site.auctions.pc?.[0].buyout_price, site.auctions.pc?.[0].closed], [100, false]);
  // Once it is through, both go out as before, for an auction of the platform now in use.
  const [b] = parseMyAuctions(site.auctions.xbox);
  await rivens.reprice(b, 90);
  await rivens.close(b);
  assert.deepEqual(site.sent, ["reprice b1 to 90 on xbox", "close b1 on xbox"]);
});

test("a sign-in or sign-out under way holds a new buyout and a Take down too", async () => {
  site.auctions = { pc: [raw("a1")] };
  const [a] = parseMyAuctions(site.auctions.pc);
  rivens.accountChanging(true);
  try {
    assert.match(await outcome(rivens.reprice(a, 90)), /^threw: .*being changed.*nothing was sent/);
    assert.match(await outcome(rivens.close(a)), /^threw: .*being changed.*nothing was sent/);
  } finally {
    rivens.accountChanging(false);
  }
  assert.deepEqual(site.sent, []);
});

test("a create that got no answer isn't counted as put up because the new platform has an auction of that riven", async () => {
  // The same riven is up on Xbox already; on PC it isn't, and this create is never made.
  site.auctions = { pc: [], xbox: [raw("x1")] };
  site.lost.add("create");
  const out = held();
  site.hold = (what) => (what === "create" ? out.p : undefined);
  const sell = rivens.sell(item, 100, 100);
  await settle();
  assert.deepEqual(site.sent, ["create on pc"]);
  // The platform changes while the create is out; the look after it reads Xbox's auctions.
  await mkt.usePlatform("xbox");
  out.go();
  assert.match(await outcome(sell), /^threw: .*timed out/, "the create's own reason, not put up");
  assert.deepEqual(site.auctions.pc, []);
  assert.deepEqual(site.sent, ["create on pc"]);
});

test("a create that got no answer across a switch, but was made: back on its platform, Sell reads first and sends nothing more", async () => {
  site.auctions = { pc: [], xbox: [] };
  site.lost.add("create");
  site.madeAnyway = true;
  const out = held();
  site.hold = (what) => (what === "create" ? out.p : undefined);
  const sell = rivens.sell(item, 100, 100);
  await settle();
  await mkt.usePlatform("xbox");
  out.go();
  assert.match(await outcome(sell), /^threw: .*timed out/);
  await mkt.usePlatform("pc");
  site.hold = null;
  assert.match(await outcome(rivens.sell(item, 100, 100)), /^threw: .*already up/);
  assert.deepEqual(site.sent, ["create on pc"]);
});
