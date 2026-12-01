// The words of warframe.market's errors are a contract between the two sides: the Rust side writes
// them (src-tauri/src/market.rs, MarketError's Display) and the page decides by them, with the
// patterns in src/lib/core/marketErrors.ts. This test reads market.rs as text, as links.test.ts
// does for the link sites, and fails when a message the page depends on is gone or reworded so
// that a pattern no longer matches it. It also runs every message through the matchers as they
// were before they were gathered in one module, and holds that the answers are the same.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as W from "../src/lib/core/marketErrors";
import { soldFailure, soldOutNotice, type SoldOut } from "../src/lib/core/soldOut";
import { deferredUntil, waitWords } from "../src/lib/core/marketWait";

const rust = readFileSync(new URL("../src-tauri/src/market.rs", import.meta.url), "utf8");

/** The text between `start` and the first line holding only "}" after it. */
function block(start: string): string {
  const at = rust.indexOf(start);
  assert.ok(at >= 0, `market.rs has ${start}`);
  const end = rust.indexOf("\n}\n", at);
  assert.ok(end > at, `the end of ${start}`);
  return rust.slice(at, end);
}

/** The variants of MarketError, as the enum lists them. */
const variants = [...block("pub enum MarketError {").matchAll(/^ {4}([A-Z]\w*)\s*[(,]/gm)].map((m) => m[1]);

/** Each variant's words as Display writes them: the format string, its argument named. */
const templates = new Map<string, string>();
for (const m of block("impl std::fmt::Display for MarketError").matchAll(/MarketError::(\w+)(?:\((\w+)\))? => write!\(f, "((?:[^"\\]|\\.)*)"\)/g)) {
  assert.ok(!templates.has(m[1]), `one arm for ${m[1]}`);
  if (m[2]) assert.ok(m[3].includes(`{${m[2]}}`), `${m[1]}'s words hold its detail`);
  templates.set(m[1], m[3]);
}

/** The variant's message with this detail (or time), as the page gets it from `blocking`. */
function message(variant: string, detail = ""): string {
  const t = templates.get(variant);
  assert.ok(t != null, `market.rs writes ${variant}`);
  return t.replace(/\{\w+\}/, detail);
}

/** The variants the page depends on: each one's words are read by some pattern. */
const KNOWN = ["NotLinked", "Unauthorized", "Rejected", "Unreachable", "Unexpected", "Storage", "Deferred"];

test("market.rs writes words for every variant the page knows, and no variant the page doesn't", () => {
  assert.deepEqual([...variants].sort(), [...KNOWN].sort(), "MarketError's variants: a new one is placed in core/marketErrors.ts and here");
  assert.deepEqual([...templates.keys()].sort(), [...KNOWN].sort(), "each variant has its words in Display");
  assert.equal(message("NotLinked"), W.NOT_SIGNED_IN_WORDS, "the page writes NotLinked's words itself too");
  assert.ok(message("Deferred", "1").startsWith(`${W.DEFERRED_WORDS} `), "Deferred's words before its time");
});

// ---- each pattern against the messages it is for, by their own fixed words

const AT = 1795744859843;
/** One message of each kind, with a detail that holds no word any pattern reads. */
function kinds(): Record<string, string> {
  return {
    notLinked: message("NotLinked"),
    unauthorized: message("Unauthorized"),
    refused: message("Rejected", "400 Example refusal"),
    forbidden: message("Rejected", "403 Example refusal"),
    serverError: message("Rejected", "504 Example gateway timeout"),
    ownCheck: message("Rejected", "bad order id"),
    unreachable: message("Unreachable", "Network Error: Example reset"),
    unexpected: message("Unexpected", "expected value at line 1 column 1"),
    storage: message("Storage", "Example keyring error"),
    deferred: message("Deferred", String(AT)),
    deferredShown: waitWords(message("Deferred", String(AT))),
  };
}

/** Which of kinds() each pattern matches; every other kind it must not. */
const MATCHES: [string, RegExp, string[]][] = [
  ["DEFERRED", W.DEFERRED, ["deferred"]],
  ["DEFERRED_MS", W.DEFERRED_MS, ["deferred"]],
  ["SIGNED_OUT", W.SIGNED_OUT, ["notLinked", "unauthorized"]],
  ["WAIT_ASKED", W.WAIT_ASKED, ["deferred", "deferredShown"]],
  ["SOLD_SERVER_ERROR", W.SOLD_SERVER_ERROR, ["serverError"]],
  ["SOLD_REFUSED", W.SOLD_REFUSED, ["refused", "forbidden"]],
  ["SOLD_SIGN_IN_REFUSED", W.SOLD_SIGN_IN_REFUSED, ["unauthorized"]],
  ["SOLD_REJECTED", W.SOLD_REJECTED, ["refused", "forbidden", "serverError", "ownCheck"]],
  ["SOLD_WAIT_ASKED", W.SOLD_WAIT_ASKED, ["deferred", "deferredShown"]],
  ["SOLD_NOT_SIGNED_IN", W.SOLD_NOT_SIGNED_IN, ["notLinked"]],
  ["SOLD_NOT_KEPT", W.SOLD_NOT_KEPT, ["storage"]],
  ["SOLD_UNREAD", W.SOLD_UNREAD, ["unexpected"]],
  ["SOLD_UNREACHABLE", W.SOLD_UNREACHABLE, ["unreachable"]],
  // The +rep rewording: only a refusal that is not a sign-out (Rejected writes the status first)
  // meets REP_REFUSED by its own words; no message's own words meet REP_RATE_LIMITED.
  ["REP_REFUSED", W.REP_REFUSED, ["forbidden"]],
  ["REP_RATE_LIMITED", W.REP_RATE_LIMITED, []],
];

test("each pattern matches the Rust side's messages it is for, and no other", () => {
  const all = kinds();
  for (const [name, re, wanted] of MATCHES)
    for (const [kind, text] of Object.entries(all)) {
      assert.equal(re.test(text), wanted.includes(kind), `${name} on ${kind}: "${text}"`);
      assert.equal(re.test(`Error: ${text}`), name.startsWith("SOLD_") ? false : wanted.includes(kind), `${name} on ${kind} with "Error: " before it`);
    }
});

test("a Sold's verdict from each message, with or without \"Error: \" before it", () => {
  const all = kinds();
  const verdict: Record<string, string> = { notLinked: "unsent", unauthorized: "refused", refused: "refused", forbidden: "refused", serverError: "unclear", ownCheck: "unsent", unreachable: "unclear", unexpected: "unclear", storage: "unsent", deferred: "unsent", deferredShown: "unsent" };
  for (const [kind, text] of Object.entries(all)) {
    assert.equal(soldFailure(text), verdict[kind], kind);
    assert.equal(soldFailure(`Error: ${text}`), verdict[kind], `${kind}, "Error: " first`);
  }
});

test("a Sold's verdict on a refusal as send_once writes it: the status first, read from market.rs", () => {
  // The verdict tells a server error (the change may have been made) from a refusal by the status
  // at the start of Rejected's detail. The details above are written by hand; these are built from
  // send_once's own format strings, so a status moved elsewhere in them fails here.
  const at = rust.indexOf("fn send_once(");
  assert.ok(at >= 0, "market.rs has send_once");
  const end = rust.indexOf("\n    }\n", at);
  assert.ok(end > at, "the end of send_once");
  const formats = [...rust.slice(at, end).matchAll(/MarketError::Rejected\(format!\("((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
  assert.deepEqual(formats, ["403 {}", "{code} {}"], "send_once's refusals: a 403 that is not a sign-out, and any other status");
  const refusal = (format: string, code: number) => message("Rejected", format.replace("{code}", String(code)).replace("{}", "Example detail"));
  const verdicts: [string, number, string][] = [
    ["403 {}", 403, "refused"],
    ["{code} {}", 503, "unclear"],
    ["{code} {}", 404, "refused"],
  ];
  for (const [format, code, verdict] of verdicts) {
    const text = refusal(format, code);
    assert.equal(soldFailure(text), verdict, `${code}: "${text}"`);
    assert.equal(soldFailure(`Error: ${text}`), verdict, `${code}, "Error: " first`);
  }
});

test("unreachable and unreadable answers decide nothing: no verdict, sign-out or wait pattern names them", () => {
  // market.rs says no code branches on Unreachable or Unexpected. That holds for every decision:
  // a Sold's verdict ("unclear", by soldFailure's last line), sign-out, a wait and the +rep
  // rewording. Only the words of an "unclear" Sold at the next start tell them apart.
  const deciding = MATCHES.filter(([name]) => name !== "SOLD_UNREAD" && name !== "SOLD_UNREACHABLE");
  for (const text of [message("Unreachable", "Network Error: Example reset"), message("Unexpected", "expected value at line 1 column 1")]) {
    for (const [name, re] of deciding) assert.equal(re.test(text), false, `${name} on "${text}"`);
    assert.equal(soldFailure(text), "unclear");
  }
  assert.ok(W.SOLD_UNREACHABLE.test(message("Unreachable", "x")) && W.SOLD_UNREAD.test(message("Unexpected", "x")), "the notice's own words for each");
});

test("the +rep rewording's other parts are met only by text that happens to hold them", () => {
  // An unreachable error carries the address, with the partner's name; a refusal carries the
  // server's own text. Said as before: these words are kept as they were.
  const named = message("Unreachable", "https://api.warframe.market/v1/profile/exampleplayer429/review: Network Error: Example");
  assert.ok(W.REP_RATE_LIMITED.test(named));
  assert.equal(W.repFailureWords(named), "warframe.market asked to slow down: try again in a minute");
  assert.ok(W.WAIT_ASKED.test(W.repFailureWords(named)), "and automatic +rep stops its run on it");
  const served = message("Rejected", "400 {\"error\":\"Unauthorized example\"}");
  assert.ok(W.REP_REFUSED.test(served));
  assert.equal(W.repFailureWords(served), "warframe.market refused it: your account may not be allowed to leave reviews yet, or your sign-in expired (sign out on Orders and in again)");
  // A real 401 and a real 429 come as the variants' own words, passed on as they are.
  assert.equal(W.repFailureWords(message("Unauthorized")), message("Unauthorized"));
  const wait = waitWords(message("Deferred", String(AT)));
  assert.equal(W.repFailureWords(`Error: ${wait}`), wait);
});

// ---- the matchers as they were before this module (main at 324c063), word for word

const OLD = {
  DEFERRED: /warframe\.market asked us to wait until (\d{12,14})\b/,
  isAuthError: (e: unknown) => /refused the sign-in|Not signed in/i.test(String(e)),
  slow: /slow down|asked us to wait/,
  soldFailure(why: string): string {
    const w = why.replace(/^Error:\s*/, "").trim();
    if (w === "it's no longer listed (already sold or removed)") return "gone";
    if (/^warframe\.market rejected the request: 5\d\d\b/.test(w)) return "unclear";
    if (/^warframe\.market rejected the request: 4\d\d\b/.test(w) || /^warframe\.market refused the sign-in\b/.test(w)) return "refused";
    if (/^warframe\.market rejected the request: /.test(w) || /^warframe\.market asked us to wait until\b/.test(w) || /^Not signed in to warframe\.market\b/.test(w) || /^couldn't keep the warframe\.market sign-in\b/.test(w)) return "unsent";
    return "unclear";
  },
  server: /^warframe\.market rejected the request: (5\d\d)\b/,
  unread: /^warframe\.market answered with something MyOrbiter couldn't read\b:?\s*(.*)$/s,
  unreachable: /^warframe\.market is unreachable\b/,
  ms: /\b\d{12,14}\b/,
  rep(s: string): string {
    return /Unauthorized|401|403/i.test(s) ? "warframe.market refused it: your account may not be allowed to leave reviews yet, or your sign-in expired (sign out on Orders and in again)" : /429|RateLimited/i.test(s) ? "warframe.market asked to slow down: try again in a minute" : s.replace(/^Error:\s*/, "");
  },
  waitWords(message: string, clock: (at: number) => string): string {
    const m = OLD.DEFERRED.exec(message);
    return m ? message.replace(OLD.DEFERRED, `warframe.market asked us to wait until ${clock(Number(m[1]))}`) : message;
  },
};

/** Every message the Rust side writes: each variant with the details market.rs gives it, and more. */
function everyMessage(): string[] {
  const details: Record<string, string[]> = { NotLinked: [""], Unauthorized: [""], Rejected: [], Unreachable: [], Unexpected: [], Storage: [], Deferred: [] };
  // MyOrbiter's own checks and fixed details, as market.rs writes them.
  for (const m of rust.matchAll(/MarketError::(Rejected|Unexpected|Storage|Unreachable)\("((?:[^"\\]|\\.)*)"\.into\(\)\)/g)) details[m[1]].push(m[2]);
  for (const m of rust.matchAll(/MarketError::(Rejected|Unexpected)\(format!\("((?:[^"\\]|\\.)*)"/g)) details[m[1]].push(m[2].replace(/\{code\}/g, "503").replace(/\{what\}/g, "your orders").replace(/\{\}/g, "2").replace(/\{[^}]*\}/g, "Example"));
  assert.ok(details.Rejected.includes("bad order id") && details.Rejected.some((d) => d.startsWith("sign-in returned 503")), "market.rs's own checks are read");
  // An answer with its status, as send_once writes it, and the server's own text after it.
  for (const code of [400, 401, 403, 404, 409, 429, 500, 502, 503, 504]) details.Rejected.push(`${code} Example`, `${code} {"error":{"request":["app.example"]}}`, `${code} `);
  details.Rejected.push("403 Unauthorized example", "400 RateLimited example", "4000 Example", "40 Example");
  // A transport error, as ureq writes it: the address first.
  details.Unreachable.push("Network Error: Example reset", "https://api.warframe.market/v2/orders/item/example: Dns Failed: Example", "https://api.warframe.market/v1/profile/exampleplayer429/review: Connection Failed: Example", "https://api.warframe.market/v1/profile/exampleplayer401/reviews/: Network Error: Example", "");
  details.Unexpected.push("expected value at line 1 column 1", "EOF while parsing", "");
  details.Storage.push("Example keyring error", "");
  details.Deferred.push(String(AT), "1764000000000", "1795744842900", "12", "2:05 PM", "14:05:30", "오후 02:05");
  const out: string[] = ["it's no longer listed (already sold or removed)", "warframe.market answered too late", "", "Sign in to warframe.market on Orders first"];
  for (const [variant, ds] of Object.entries(details))
    for (const d of ds) {
      const m = message(variant, d);
      const clock = OLD.waitWords(m, (at) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
      for (const x of new Set([m, clock])) out.push(x, `Error: ${x}`, ` ${x} `, `${x}.`);
    }
  return out;
}

test("every message gets the same answers from the matchers as they were and as they are now", () => {
  const all = everyMessage();
  assert.ok(all.length > 300, `${all.length} messages`);
  const now = AT - 10 * 60_000;
  for (const s of all) {
    assert.equal(soldFailure(s), OLD.soldFailure(s), `soldFailure: "${s}"`);
    assert.equal(W.SIGNED_OUT.test(String(s)), OLD.isAuthError(s), `isAuthError: "${s}"`);
    assert.equal(W.WAIT_ASKED.test(s), OLD.slow.test(s), `slow down or wait: "${s}"`);
    assert.equal(W.repFailureWords(s), OLD.rep(s), `+rep words: "${s}"`);
    assert.equal(W.repFailureWords(OLD.rep(s)), OLD.rep(OLD.rep(s)), `+rep words, said again: "${s}"`);
    assert.equal(deferredUntil(s), OLD.DEFERRED.exec(s) ? Number(OLD.DEFERRED.exec(s)![1]) : null, `deferredUntil: "${s}"`);
    assert.equal(waitWords(s, now), OLD.waitWords(s, (at) => (at - now < 60_000 ? new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }))), `waitWords: "${s}"`);
    const w = s.replace(/^Error:\s*/, "").trim();
    assert.deepEqual(W.SOLD_SERVER_ERROR.exec(w)?.slice(), OLD.server.exec(w)?.slice(), `a server error: "${s}"`);
    assert.deepEqual(W.SOLD_UNREAD.exec(w)?.slice(), OLD.unread.exec(w)?.slice(), `unread: "${s}"`);
    assert.equal(W.SOLD_UNREACHABLE.test(w), OLD.unreachable.test(w), `unreachable: "${s}"`);
    assert.deepEqual(W.DEFERRED_MS.exec(s)?.slice(), OLD.ms.exec(s)?.slice(), `a time in ms: "${s}"`);
  }
});

test("the patterns are the ones they were, character for character", () => {
  const same: [RegExp, RegExp][] = [
    [W.DEFERRED, OLD.DEFERRED],
    [W.SIGNED_OUT, /refused the sign-in|Not signed in/i],
    [W.WAIT_ASKED, OLD.slow],
    [W.SOLD_SERVER_ERROR, OLD.server],
    [W.SOLD_UNREAD, OLD.unread],
    [W.SOLD_UNREACHABLE, OLD.unreachable],
    [W.DEFERRED_MS, OLD.ms],
    [W.REP_REFUSED, /Unauthorized|401|403/i],
    [W.REP_RATE_LIMITED, /429|RateLimited/i],
    [W.SOLD_REFUSED, /^warframe\.market rejected the request: 4\d\d\b/],
    [W.SOLD_SIGN_IN_REFUSED, /^warframe\.market refused the sign-in\b/],
    [W.SOLD_REJECTED, /^warframe\.market rejected the request: /],
    [W.SOLD_WAIT_ASKED, /^warframe\.market asked us to wait until\b/],
    [W.SOLD_NOT_SIGNED_IN, /^Not signed in to warframe\.market\b/],
    [W.SOLD_NOT_KEPT, /^couldn't keep the warframe\.market sign-in\b/],
  ];
  for (const [now, was] of same) assert.deepEqual([now.source, now.flags], [was.source, was.flags], now.source);
  // A shared pattern is never global or sticky: its test and exec keep no place between calls.
  for (const re of Object.values(W)) if (re instanceof RegExp) assert.ok(!re.global && !re.sticky, re.source);
});

test("an unclear Sold is told in the same words for each kind of message", () => {
  const r: SoldOut = { key: "a|1", id: "a", item: "Example Prime Set", rank: null, quantity: 1, platinum: 20, at: AT - 60_000, answer: "unclear" };
  const said = (why: string) => soldOutNotice({ ...r, why }, AT).body;
  assert.match(said(message("Unreachable", "Network Error: Example")), /answer didn't come through, or not in full/);
  assert.match(said(message("Unexpected", "expected value at line 1")), /couldn't read the answer \(expected value at line 1\)/);
  assert.match(said(message("Rejected", "502 Example")), /a server error \(502\)/);
  assert.match(said("warframe.market answered too late"), /what warframe.market made of it isn't known/);
});
