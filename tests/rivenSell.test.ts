// Riven auctions: a reprice sends back what it read (only the price changes), and Sell sends once.
import "./support/runes";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { market } from "../src/lib/backend";
import { auctionOf, parseMyAuctions, type AuctionItem, type Riven, type RivenMeta } from "../src/lib/core/rivens";

globalThis.fetch = (() => {
  throw new Error("no network in tests");
}) as never;
const { rivens } = await import("../src/lib/rivenStore.svelte");
const { mkt } = await import("../src/lib/marketStore.svelte");
const real = { ...market };
beforeEach(() => {
  Object.assign(market, real);
  rivens.mine = [];
  rivens.mineAt = null;
  rivens.mineSentAt = null;
  rivens.mineError = null;
  Object.assign(rivens as unknown as object, { unchecked: false, sending: [], notFound: [], mineAsked: null });
});

const TIMED_OUT = "Couldn't reach warframe.market (timed out)";
const attrs = [
  { url_name: "critical_chance", value: 150.5, positive: true },
  { url_name: "damage_vs_grineer", value: -40.2, positive: false },
];
const item: AuctionItem = { type: "riven", weapon_url_name: "braton", name: "visi-critatis", attributes: attrs, re_rolls: 2, mastery_level: 8, mod_rank: 0, polarity: "madurai" };
const raw = (id: string, over: Partial<AuctionItem> = {}, extra: Record<string, unknown> = {}) => ({
  id, starting_price: 100, buyout_price: 100, visible: true, closed: false, note_raw: "", minimal_reputation: 0,
  item: { ...item, ...over }, ...extra,
});

test("a reprice changes the price and sends every other field back as it was read (private from the answer)", async () => {
  for (const [priv, visible] of [[true, true], [false, false], [true, false], [false, true]] as const) {
    const [a] = parseMyAuctions([raw("x", {}, { private: priv, visible, note_raw: "gg", minimal_reputation: 7, starting_price: 60, buyout_price: 100 })]);
    const sent: unknown[] = [];
    market.updateAuction = (async (_id: string, c: unknown) => void sent.push(c)) as never;
    market.myAuctions = async () => [];
    await rivens.reprice(a, 90);
    assert.deepEqual(sent, [{ starting_price: 60, buyout_price: 90, minimal_reputation: 7, private: priv, note: "gg" }]);
  }
});

test("an answer with no private field keeps what was always sent: private when hidden", () => {
  assert.equal(parseMyAuctions([raw("x")])[0].private, false);
  assert.equal(parseMyAuctions([raw("x", {}, { visible: false })])[0].private, true);
  assert.equal(parseMyAuctions([raw("x", {}, { visible: false, private: false })])[0].private, false);
});

test("Sell sends nothing when the read of your auctions fails, and says so", async () => {
  let creates = 0;
  market.myAuctions = async () => {
    throw new Error(TIMED_OUT);
  };
  market.createAuction = (async () => void creates++) as never;
  await assert.rejects(rivens.sell(item, 100, 100), /could not check the auctions already up/);
  await assert.rejects(rivens.sell(item, 100, 100), /could not check the auctions already up/);
  assert.equal(creates, 0);
});

test("a create that timed out, then a failed look: Sell again reads first and sends nothing until it can", async () => {
  let creates = 0;
  let readable = true;
  let made = false;
  market.myAuctions = async () => {
    if (!readable) throw new Error(TIMED_OUT);
    return made ? [raw("new")] : [];
  };
  market.createAuction = (async () => {
    creates++;
    made = true;
    readable = false; // the site made it, then stopped answering
    throw new Error(TIMED_OUT);
  }) as never;
  await assert.rejects(rivens.sell(item, 100, 100), /timed out/);
  // The list from before the create is under half a minute old, yet it isn't trusted.
  await assert.rejects(rivens.sell(item, 100, 100), /could not check the auctions already up/);
  assert.equal(creates, 1);
  readable = true;
  await assert.rejects(rivens.sell(item, 100, 100), /already up/);
  assert.equal(creates, 1);
});

test("a create that failed isn't reported as listed because another riven for the weapon is up", async () => {
  let reads = 0;
  market.createAuction = (async () => {
    throw new Error(TIMED_OUT);
  }) as never;
  const others: Partial<AuctionItem>[] = [{ name: "other-riven-name" }, { attributes: [attrs[0]] }, { attributes: [{ ...attrs[0], value: 120 }, attrs[1]] }, { re_rolls: 3 }, { polarity: "naramon" }, { mod_rank: 8 }, { mastery_level: 11 }];
  for (const over of others) {
    reads = 0;
    rivens.mineAt = null;
    market.myAuctions = async () => (reads++ === 0 ? [] : [raw("other", over)]) as never;
    await assert.rejects(rivens.sell(item, 100, 100), /timed out/, JSON.stringify(over));
  }
});

test("a create that timed out but was made is not reported as failed, whatever the order of its stats", async () => {
  let reads = 0;
  market.myAuctions = async () => (reads++ === 0 ? [] : [raw("new", { attributes: [...attrs].reverse() })]) as never;
  market.createAuction = (async () => {
    throw new Error(TIMED_OUT);
  }) as never;
  await rivens.sell(item, 100, 100);
  assert.deepEqual(rivens.mine.map((a) => a.id), ["new"]);
});

test("a create that worked, then a failed read: Sell again within half a minute reads first and sends nothing", async () => {
  let creates = 0;
  let readable = true;
  market.myAuctions = async () => {
    if (!readable) throw new Error(TIMED_OUT);
    return [];
  };
  market.createAuction = (async () => {
    creates++;
    readable = false; // made, and the read after it fails
  }) as never;
  await rivens.sell(item, 100, 100);
  assert.equal(creates, 1);
  await assert.rejects(rivens.sell(item, 100, 100), /could not check the auctions already up/);
  assert.equal(creates, 1);
});

// ------------------------------------------------------------------ one riven, one auction

/** Creates that stay out until `answer` is called (made or not), as on a slow site. */
function slowCreate() {
  const sent: AuctionItem[] = [];
  const out: ((made: boolean) => void)[] = [];
  market.createAuction = ((body: { item: AuctionItem }) => {
    sent.push(body.item);
    return new Promise<void>((ok, fail) => out.push((made) => (made ? ok() : fail(new Error("warframe.market rejected the request: 400 bad request")))));
  }) as never;
  /** Answers every create still out. */
  const answer = (made: boolean) => out.splice(0).forEach((f) => f(made));
  return { sent, answer };
}
const settle = () => new Promise((r) => setTimeout(r, 0));
const twin: AuctionItem = { ...item, attributes: [{ ...attrs[0], value: 132.1 }, { ...attrs[1], value: -51.7 }], re_rolls: 5 };

test("a second Sell for the same riven while the first create has no answer yet sends nothing; once it has ended, Sell works as before", async () => {
  market.myAuctions = async () => [];
  const create = slowCreate();
  const first = rivens.sell(item, 100, 100);
  await settle();
  assert.equal(create.sent.length, 1);
  // The form was cancelled and a new one opened: the store refuses, with no read and no create.
  let reads = 0;
  market.myAuctions = async () => (reads++, []);
  const again = assert.rejects(rivens.sell(item, 100, 100), /still being put up/);
  const reordered = assert.rejects(rivens.sell({ ...item, attributes: [...attrs].reverse() }, 100, 100), /still being put up/, "the same riven, its stats in another order");
  await settle();
  assert.equal(create.sent.length, 1, "one create, not two");
  assert.equal(reads, 0);
  await again;
  await reordered;
  // The first ends (not made: the site said so); a new Sell sends again.
  create.answer(false);
  await assert.rejects(first, /rejected/);
  const second = rivens.sell(item, 100, 100);
  await settle();
  assert.equal(create.sent.length, 2);
  create.answer(true);
  await second;
});

test("a second Sell is refused during the look after a failed create too, until that look has ended", async () => {
  let creates = 0;
  const looks: ((v: unknown[]) => void)[] = [];
  let reads = 0;
  market.myAuctions = (() => (reads++ === 0 ? Promise.resolve([]) : new Promise((ok) => looks.push(ok)))) as never;
  market.createAuction = (async () => {
    creates++;
    throw new Error(TIMED_OUT);
  }) as never;
  const first = assert.rejects(rivens.sell(item, 100, 100), /timed out/);
  await settle();
  assert.equal(reads, 2, "the look after the failed create is out");
  const second = assert.rejects(rivens.sell(item, 100, 100), /still being put up/);
  await settle();
  assert.equal(creates, 1, "one create, not two");
  looks.splice(0).forEach((f) => f([]));
  await first;
  await second;
});

/**
 * The page's read of your auctions is sent, then Sell's create; the page read's answer (the list
 * from before the create) comes back last. Returns how many creates went out over two presses.
 */
async function pageReadAnsweredLast(made: "worked" | "timed out but made") {
  let creates = 0;
  let up: ReturnType<typeof raw>[] = [];
  let answerPage: (v: unknown) => void = () => {};
  let calls = 0;
  market.myAuctions = (() => (calls++ === 0 ? new Promise((ok) => (answerPage = ok)) : Promise.resolve(up))) as never;
  market.createAuction = (async () => {
    creates++;
    up = [...up, raw(`n${creates}`)];
    if (made === "timed out but made") throw new Error(TIMED_OUT);
  }) as never;
  const page = rivens.refreshMine(`page-read-${made}`);
  await settle();
  await rivens.sell(item, 100, 100);
  assert.deepEqual(rivens.mine.map((a) => a.id), ["n1"], "Sell's own read shows it up");
  answerPage([]); // the page read, sent before the create, answers after it
  await page;
  await rivens.sell(item, 100, 100).catch(() => {});
  return creates;
}

test("a page read sent before a create that worked and answered after it doesn't let a second create through", async () => {
  assert.equal(await pageReadAnsweredLast("worked"), 1);
});

test("a page read sent before a create that timed out but was found, answered after it, doesn't let a second create through", async () => {
  assert.equal(await pageReadAnsweredLast("timed out but made"), 1);
});

test("a dropped page read leaves the fresher list and its time, and nothing waits for it", async () => {
  let answerPage: (v: unknown) => void = () => {};
  let calls = 0;
  market.myAuctions = (() => (calls++ === 0 ? new Promise((ok) => (answerPage = ok)) : Promise.resolve([raw("fresh")]))) as never;
  market.createAuction = (async () => {}) as never;
  const page = rivens.refreshMine("dropped-read");
  await settle();
  await rivens.sell({ ...item, weapon_url_name: "soma" }, 100, 100);
  const at = rivens.mineAt;
  answerPage([]);
  assert.equal(await page, undefined);
  assert.deepEqual(rivens.mine.map((a) => a.id), ["fresh"]);
  assert.equal(rivens.mineAt, at);
  // A page read sent after Sell's has ended is taken as before.
  market.myAuctions = async () => [];
  assert.equal(await rivens.loadMine(), true);
  assert.deepEqual(rivens.mine, []);
});

test("Sell's own look after a create isn't lost to another Sell's read that ended meanwhile: no second create", async () => {
  const other: AuctionItem = { ...item, weapon_url_name: "soma" };
  // Reads answered by hand, in the order the test gives.
  const reads: { ok: (v: unknown) => void; fail: (e: Error) => void }[] = [];
  market.myAuctions = (() => new Promise((ok, fail) => reads.push({ ok, fail }))) as never;
  let creates = 0;
  let answerCreate: () => void = () => {};
  market.createAuction = ((body: { item: AuctionItem }) => {
    if (body.item.weapon_url_name === item.weapon_url_name) creates++;
    return new Promise<void>((ok) => (answerCreate = ok));
  }) as never;
  // A fresh list, and the other riven carries a "read first" mark (its create failed and wasn't found).
  const page = rivens.loadMine();
  reads.shift()!.ok([]);
  await page;
  Object.assign(rivens as unknown as object, { notFound: [other] });
  // This riven's Sell goes by the fresh list and sends its create; the other's Sell reads first.
  const first = rivens.sell(item, 100, 100);
  await settle();
  assert.equal(creates, 1);
  const otherSell = assert.rejects(rivens.sell(other, 100, 100), /could not check/);
  await settle();
  const otherRead = reads.shift()!;
  // The create ends (made), and this Sell's look goes out; then the other's read ends (failed).
  answerCreate();
  await settle();
  const look = reads.shift()!;
  otherRead.fail(new Error(TIMED_OUT));
  await otherSell;
  look.ok([raw("made")]);
  await first;
  // A second press on this riven: already up, nothing sent.
  market.myAuctions = async () => [raw("made")];
  market.createAuction = (async () => void creates++) as never;
  const again = await rivens.sell(item, 100, 100).then(() => "sent", (e: Error) => e.message);
  assert.equal(creates, 1, "one create, not two");
  assert.match(again, /already up/);
});

test("while one riven is being put up, another of the same weapon and name can be", async () => {
  market.myAuctions = async () => [];
  const create = slowCreate();
  const first = rivens.sell(item, 100, 100, "", 0, [twin]);
  await settle();
  const second = rivens.sell(twin, 100, 100, "", 0, [item]);
  await settle();
  assert.equal(create.sent.length, 2);
  create.answer(true);
  await Promise.all([first, second]);
});

test("after a create that got no answer and was not found, the next Sell reads first, however fresh the list, and sends nothing if that read fails", async () => {
  let creates = 0;
  let reads = 0;
  let readable = true;
  market.myAuctions = async () => {
    reads++;
    if (!readable) throw new Error(TIMED_OUT);
    return [];
  };
  market.createAuction = (async () => {
    creates++;
    throw new Error(TIMED_OUT);
  }) as never;
  await assert.rejects(rivens.sell(item, 100, 100), /timed out/);
  assert.equal(creates, 1);
  // The look after it worked and did not show the riven; the list is seconds old.
  readable = false;
  await assert.rejects(rivens.sell(item, 100, 100), /could not check the auctions already up/);
  assert.equal(creates, 1, "nothing sent without a read");
  // That read works and doesn't show it: it is sent again (what the site makes after this read can't be seen from here).
  readable = true;
  reads = 0;
  await assert.rejects(rivens.sell(item, 100, 100), /timed out/);
  assert.equal(reads, 2, "a read before the create, and the look after it");
  assert.equal(creates, 2);
});

test("after a create that got no answer and was not found, the next Sell reads first and finds it if it was made later", async () => {
  let creates = 0;
  let made = false;
  market.myAuctions = async () => (made ? [raw("late")] : []) as never;
  market.createAuction = (async () => {
    creates++;
    throw new Error(TIMED_OUT);
  }) as never;
  await assert.rejects(rivens.sell(item, 100, 100), /timed out/);
  made = true; // the site made it after the look
  await assert.rejects(rivens.sell(item, 100, 100), /already up/);
  assert.equal(creates, 1);
});

// A known corner, kept on purpose and not a wanted behaviour: this riven's auction given back
// changed so that it is exactly a twin (alike in all but its values) counts as the twin's, and this
// riven is put up again. A later change that knows an auction by its id should turn this test round
// (no create, "already up").
test("known corner, to be turned round once auctions are known by id: an auction given back with a twin's values counts as the twin's", async () => {
  let creates = 0;
  const alike: AuctionItem = { ...item, attributes: [{ ...attrs[0], value: 148.3 }, { ...attrs[1], value: -38.9 }] };
  // This riven is up; the site gives its auction back with values that are exactly the twin's.
  market.myAuctions = async () => [raw("mine", { attributes: alike.attributes })] as never;
  market.createAuction = (async () => void creates++) as never;
  await rivens.sell(item, 100, 100, "", 0, [alike]);
  assert.equal(creates, 1, "today: sent a second time");
});

test("two rivens of one weapon with one name can both be put up, and neither twice", async () => {
  let creates = 0;
  let up: ReturnType<typeof raw>[] = [raw("first")];
  market.myAuctions = async () => up as never;
  market.createAuction = (async (body: { item: AuctionItem }) => {
    creates++;
    up = [...up, raw(`n${creates}`, body.item)];
  }) as never;
  await rivens.sell(twin, 100, 100, "", 0, [item]);
  assert.equal(creates, 1, "the twin goes up beside the first");
  rivens.mineAt = null;
  await assert.rejects(rivens.sell(item, 100, 100, "", 0, [twin]), /already up/);
  rivens.mineAt = null;
  await assert.rejects(rivens.sell(twin, 100, 100, "", 0, [item]), /already up/);
  assert.equal(creates, 1);
});

test("an auction the site gives back with values rounded another way still counts as this riven being up, for it and for its twin", async () => {
  let creates = 0;
  const rounded = raw("first", { attributes: [{ ...attrs[0], value: 151 }, { ...attrs[1], value: -40 }] });
  market.myAuctions = async () => [rounded] as never;
  market.createAuction = (async () => void creates++) as never;
  await assert.rejects(rivens.sell(item, 100, 100, "", 0, [twin]), /already up/);
  rivens.mineAt = null;
  await assert.rejects(rivens.sell(twin, 100, 100, "", 0, [item]), /already up/, "it can't be told from the twin: neither goes");
  // An auction that carries no stats at all can't be told apart either.
  market.myAuctions = async () => [{ id: "bare", closed: false, item: { type: "riven", weapon_url_name: "braton", name: "visi-critatis" } }] as never;
  rivens.mineAt = null;
  await assert.rejects(rivens.sell(twin, 100, 100, "", 0, [item]), /already up/);
  assert.equal(creates, 0);
});

test("the card's up-for-sale mark tells two rivens of one name apart the same way", () => {
  const meta: RivenMeta = {
    weapons: [{ slug: "braton", gameRef: "/W/Braton", name: "Braton", group: "primary", rivenType: "rifle" }],
    attributes: [
      { slug: "critical_chance", gameRef: "WeaponCritChanceMod", name: "Critical Chance", unit: "percent" },
      { slug: "damage_vs_grineer", gameRef: "WeaponFactionDamageGrineer", name: "Damage to Grineer", unit: "percent" },
    ],
  };
  const stat = (tag: string, value: number, buff: boolean) => ({ tag, label: tag, display: "", value, buff, quality: 0.5, grade: "B", spliced: false });
  const card = (id: string, cc: number, rerolls: number): Riven => ({
    id, type: "LotusRifleRandomModRare", kind: "Rifle", weapon: "Braton", weaponUnique: "/W/Braton", image: null, name: "Visi-Critatis", rank: 0, rerolls, mastery: 8, polarity: "madurai",
    stats: [stat("WeaponCritChanceMod", cc, true), stat("WeaponFactionDamageGrineer", -0.402, false)], quality: 0.5, grade: "B", spliced: false, companion: false,
  });
  const a = card("a", 1.505, 2);
  const b = card("b", 1.321, 5);
  const listed = parseMyAuctions([raw("up")]);
  assert.equal(auctionOf(meta, a, listed, [a, b])?.id, "up");
  assert.equal(auctionOf(meta, b, listed, [a, b]), undefined, "the twin isn't marked as up");
  const rounded = parseMyAuctions([raw("up", { attributes: [{ ...attrs[0], value: 151 }, attrs[1]] })]);
  assert.equal(auctionOf(meta, a, rounded, [a, b])?.id, "up");
  assert.equal(auctionOf(meta, b, rounded, [a, b])?.id, "up", "one that can't be told apart marks both");
  assert.equal(auctionOf(meta, b, listed)?.id, "up", "without the other rivens, weapon and name as before");
});

test("when the read before a Sell fails, the message gives its reason", async () => {
  let creates = 0;
  market.createAuction = (async () => void creates++) as never;
  const at = Date.UTC(2026, 0, 1, 14, 5);
  market.myAuctions = async () => {
    throw new Error(`warframe.market asked us to wait until ${at}`);
  };
  await assert.rejects(rivens.sell(item, 100, 100), (e: Error) => /could not check the auctions already up on warframe\.market, so nothing was sent/.test(e.message) && /asked us to wait until \d\d:\d\d/.test(e.message) && !e.message.includes(String(at)));
  market.myAuctions = async () => {
    throw new Error("Not signed in to warframe.market");
  };
  await assert.rejects(rivens.sell(item, 100, 100), /nothing was sent.*not signed in to warframe\.market/i);
  assert.equal(creates, 0);
});

// ------------------------------------------------------------------ an answer that isn't a list

/** What warframe.market's profile read gives back when `payload.auctions` is missing (market.rs: Null). */
const NOT_A_LIST = null;

test("Sell sends nothing when its own read of your auctions isn't a list, and says so", async () => {
  let creates = 0;
  market.createAuction = (async () => void creates++) as never;
  for (const odd of [NOT_A_LIST, undefined, {}, "error"]) {
    market.myAuctions = async () => odd as never;
    await assert.rejects(rivens.sell(item, 100, 100), /could not check the auctions already up.*nothing was sent.*wasn't a list of auctions/, JSON.stringify(odd));
  }
  assert.equal(creates, 0);
});

test("a page's read that wasn't a list, seconds old, isn't gone by: Sell reads first and sends nothing", async () => {
  let creates = 0;
  let reads = 0;
  market.createAuction = (async () => void creates++) as never;
  market.myAuctions = async () => (reads++, NOT_A_LIST) as never;
  assert.equal(await rivens.loadMine(), true, "the pages keep it as none, as before");
  assert.deepEqual(rivens.mine, []);
  assert.ok(rivens.mineAt != null);
  assert.match(rivens.mineError ?? "", /wasn't a list/, "and the page can say so");
  await assert.rejects(rivens.sell(item, 100, 100), /wasn't a list/);
  assert.equal(reads, 2, "Sell read again rather than going by the page's answer");
  assert.equal(creates, 0);
});

test("a page's read that wasn't a list doesn't clear the read-first mark a lost check left", async () => {
  let creates = 0;
  let answer: unknown = [];
  let readable = true;
  market.myAuctions = async () => {
    if (!readable) throw new Error(TIMED_OUT);
    return answer as never;
  };
  market.createAuction = (async () => {
    creates++;
    readable = false; // made, and the read after it fails
  }) as never;
  await rivens.sell(item, 100, 100);
  assert.equal(creates, 1);
  // A page reads: no list. The mark stays, so the next Sell reads first; its read is no list either.
  readable = true;
  answer = NOT_A_LIST;
  await rivens.loadMine();
  await assert.rejects(rivens.sell(item, 100, 100), /wasn't a list/);
  // Once a read is a list again, it shows the riven up: still one create.
  answer = [raw("made")];
  await assert.rejects(rivens.sell(item, 100, 100), /already up/);
  assert.equal(creates, 1);
});

test("a create that timed out, then looks that aren't lists: nothing more is sent until a read that is a list shows whether it went up", async () => {
  let creates = 0;
  let reads = 0;
  let answer: unknown = [];
  market.myAuctions = async () => (reads++, answer) as never;
  market.createAuction = (async () => {
    creates++;
    answer = NOT_A_LIST; // the site made it (or not), then answered with no list
    throw new Error(TIMED_OUT);
  }) as never;
  await assert.rejects(rivens.sell(item, 100, 100), /timed out/);
  assert.equal(creates, 1);
  for (let i = 0; i < 3; i++) await assert.rejects(rivens.sell(item, 100, 100), /wasn't a list/);
  assert.equal(creates, 1, "no second create on answers that say nothing");
  // A read that is a list and has it up: already up.
  answer = [raw("made")];
  await assert.rejects(rivens.sell(item, 100, 100), /already up/);
  assert.equal(creates, 1);
});

test("a create that timed out with a look that wasn't a list: a later read that is a list and lacks it lets Sell send again (Sell isn't shut for good)", async () => {
  let creates = 0;
  let answer: unknown = [];
  market.myAuctions = async () => answer as never;
  market.createAuction = (async () => {
    creates++;
    const first = creates === 1;
    answer = first ? NOT_A_LIST : answer;
    if (first) throw new Error(TIMED_OUT);
  }) as never;
  await assert.rejects(rivens.sell(item, 100, 100), /timed out/);
  answer = [];
  await rivens.sell(item, 100, 100);
  assert.equal(creates, 2);
});

test("a look after a timed-out create that isn't a list counts as failed: the next Sell of any riven reads first, however fresh that look", async () => {
  let creates = 0;
  let reads = 0;
  let readable = true;
  // Before the create: none up. The look: a body that isn't a list of auctions.
  market.myAuctions = async () => {
    if (!readable) throw new Error(TIMED_OUT);
    return (reads++ === 0 ? [] : { auctions: [raw("new")] }) as never;
  };
  market.createAuction = (async () => {
    creates++;
    throw new Error(TIMED_OUT);
  }) as never;
  await assert.rejects(rivens.sell(item, 100, 100), /timed out/);
  // Another riven, seconds later: the look is fresh, but it said nothing, so Sell reads, and that read fails.
  readable = false;
  await assert.rejects(rivens.sell({ ...item, weapon_url_name: "soma" }, 100, 100), /could not check/);
  assert.equal(creates, 1);
});

// ------------------------------------------------------------------ another platform, or signed out

test("a platform switch or a sign-out forgets your auctions, and a read sent before it isn't kept after it", async () => {
  let answerOld: (v: unknown) => void = () => {};
  market.myAuctions = (() => new Promise((ok) => (answerOld = ok))) as never;
  const old = rivens.loadMine();
  await settle();
  rivens.platformChanged();
  answerOld([raw("old-platform")]);
  await old;
  assert.deepEqual(rivens.mine, [], "the old platform's answer isn't kept");
  assert.equal(rivens.mineAt, null);
  market.myAuctions = async () => [raw("x")];
  await rivens.loadMine();
  assert.equal(rivens.mine.length, 1);
  rivens.forgetMine();
  assert.deepEqual([rivens.mine, rivens.mineAt, rivens.mineSentAt, rivens.mineError], [[], null, null, null]);
});

test("a platform switch keeps the read-first marks: a riven whose create wasn't found still reads first, even after a fresh list", async () => {
  let creates = 0;
  let readable = true;
  market.myAuctions = async () => {
    if (!readable) throw new Error(TIMED_OUT);
    return [];
  };
  market.createAuction = (async () => {
    creates++;
    throw new Error(TIMED_OUT);
  }) as never;
  await assert.rejects(rivens.sell(item, 100, 100), /timed out/);
  rivens.platformChanged();
  // The pages read the new platform's list: a list, fresh. This riven still reads first.
  assert.equal(await rivens.loadMine(), true);
  assert.ok(rivens.mineSentAt != null);
  readable = false;
  await assert.rejects(rivens.sell(item, 100, 100), /could not check/);
  assert.equal(creates, 1);
});

test("a riven being sent stays so through a platform switch: a second Sell for it sends nothing", async () => {
  market.myAuctions = async () => [];
  const create = slowCreate();
  const first = rivens.sell(item, 100, 100);
  await settle();
  assert.equal(create.sent.length, 1);
  rivens.platformChanged();
  await assert.rejects(rivens.sell(item, 100, 100), /still being put up/);
  assert.equal(create.sent.length, 1);
  create.answer(true);
  await first;
});

test("a switch or sign-out that lands between Sell's read and its create sends nothing, and says so", async () => {
  let creates = 0;
  market.createAuction = (async () => void creates++) as never;
  for (const change of [() => rivens.platformChanged(), () => rivens.forgetMine()]) {
    // Sell's read waits; any later read answers at once (no auctions).
    let answer: (v: unknown) => void = () => {};
    let held = false;
    market.myAuctions = (() => (held ? Promise.resolve([]) : ((held = true), new Promise((ok) => (answer = ok))))) as never;
    const sell = rivens.sell(item, 100, 100);
    await settle();
    change();
    answer([]);
    await assert.rejects(sell, /account or platform changed.*nothing was sent/);
  }
  assert.equal(creates, 0);
});

test("a Sell read that fails after a switch doesn't put the old account's error on the page; Sell says what changed", async () => {
  let fail: (e: Error) => void = () => {};
  market.myAuctions = (() => new Promise((_, no) => (fail = no))) as never;
  const sell = rivens.sell(item, 100, 100);
  await settle();
  rivens.forgetMine();
  fail(new Error("Not signed in to warframe.market"));
  await assert.rejects(sell, /account or platform changed.*nothing was sent/);
  assert.equal(rivens.mineError, null);
  // Without a switch, the page shows it as before.
  market.myAuctions = async () => {
    throw new Error(TIMED_OUT);
  };
  await assert.rejects(rivens.sell(item, 100, 100), /could not check.*timed out/i);
  assert.match(rivens.mineError ?? "", /timed out/);
});

test("while a sign-in, sign-out or platform switch is under way, Sell sends nothing; one whose read began before it ended sends nothing either", async () => {
  let creates = 0;
  market.createAuction = (async () => void creates++) as never;
  market.myAuctions = async () => [];
  rivens.accountChanging(true);
  await assert.rejects(rivens.sell(item, 100, 100), /being changed.*nothing was sent/);
  rivens.accountChanging(false);
  // A Sell whose read is out when the change ends: warframe.market may have answered for either.
  let answer: (v: unknown) => void = () => {};
  let held = false;
  market.myAuctions = (() => (held ? Promise.resolve([]) : ((held = true), new Promise((ok) => (answer = ok))))) as never;
  const sell = rivens.sell(item, 100, 100);
  await settle();
  rivens.accountChanging(true);
  rivens.accountChanging(false);
  answer([]);
  await assert.rejects(sell, /account or platform changed.*nothing was sent/);
  assert.equal(creates, 0);
  // After it, Sell works as before.
  await rivens.sell(item, 100, 100);
  assert.equal(creates, 1);
});

test("the market's platform switch: a Sell while warframe.market is being moved to the new platform sends nothing", async () => {
  let creates = 0;
  market.createAuction = (async () => void creates++) as never;
  market.myAuctions = async () => [];
  const setPlatform = market.setPlatform;
  let release: () => void = () => {};
  const held = new Promise<void>((ok) => (release = ok));
  market.setPlatform = (async () => {
    await held;
  }) as never;
  try {
    const change = mkt.usePlatform("xbox");
    await settle();
    await assert.rejects(rivens.sell(item, 100, 100), /being changed.*nothing was sent/);
    release();
    await change;
    assert.equal(creates, 0);
  } finally {
    release();
    market.setPlatform = setPlatform;
    await mkt.usePlatform("pc");
  }
});

test("a riven search sent before a platform switch is neither kept nor given back", async () => {
  let answer: (v: unknown) => void = () => {};
  market.rivenAuctions = (() => new Promise((ok) => (answer = ok))) as never;
  const out = rivens.search("braton", ["critical_chance"], null);
  await settle();
  rivens.platformChanged();
  answer([]);
  await assert.rejects(out, /platform changed/);
  assert.equal(rivens.searchedAt("braton", ["critical_chance"], null), null);
  // After it, searches are kept with when they were read.
  market.rivenAuctions = (async () => []) as never;
  const before = Date.now();
  await rivens.search("braton", ["critical_chance"], null);
  assert.ok((rivens.searchedAt("braton", ["critical_chance"], null) ?? 0) >= before);
});

test("the pages' read for another account or platform forgets the list read before", async () => {
  market.myAuctions = async () => [raw("a")];
  await rivens.refreshMine("acct-1|pc");
  assert.equal(rivens.mine.length, 1);
  let answer: (v: unknown) => void = () => {};
  market.myAuctions = (() => new Promise((ok) => (answer = ok))) as never;
  const next = rivens.refreshMine("acct-1|ps4");
  assert.deepEqual(rivens.mine, [], "gone before the new read answers");
  answer([]);
  await next;
});
