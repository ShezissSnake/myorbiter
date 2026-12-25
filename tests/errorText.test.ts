// One rule turns a caught error into words (core/errorText.ts). Before it, 44 places wrote their
// own, in three forms. This table runs sample errors through each old form and the new one, and
// holds where they agree, where they differ, and that no place writes its own any more.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { errorText } from "../src/lib/core/errorText";

/** The three forms the places used, word for word. */
const OLD = {
  /** 30 places: the text of what was caught, "Error:" and any spacing after it taken off. */
  anySpacing: (e: unknown) => String(e).replace(/^Error:\s*/, ""),
  /** 10 places: the same, with one space after "Error:" taken off. */
  oneSpace: (e: unknown) => String(e).replace(/^Error: /, ""),
  /** 4 places: an Error's message first, then as anySpacing. */
  messageFirst: (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error:\s*/, ""),
};

/** As the places call it now: the first two forms call it on what was caught, the third on the message. */
const NOW = {
  anySpacing: (e: unknown) => errorText(e),
  oneSpace: (e: unknown) => errorText(e),
  messageFirst: (e: unknown) => errorText(e instanceof Error ? e.message : e),
};

class Named extends Error {
  constructor(m: string) {
    super(m);
    this.name = "JobError";
  }
}

/** Sample errors: what each could be when caught. */
const SAMPLES: [string, unknown][] = [
  ["an Error", new Error("warframe.market is unreachable: Example")],
  ["a string, as a Rust error comes", "warframe.market rejected the request: 503 Example"],
  ["a string with \"Error: \" first", "Error: couldn't save the file"],
  ["an object with a message", { message: "Example message" }],
  ["an object with its own words", { toString: () => "Example words" }],
  ["odd spacing after \"Error:\"", "Error:   Example spaced"],
  ["no space after \"Error:\"", "Error:Example"],
  ["a line break after \"Error:\"", "Error:\nExample"],
  ["an Error whose message starts with a space", new Error(" Example")],
  ["an Error whose message starts with \"Error:\"", new Error("Error: Example")],
  ["an Error with no message", new Error("")],
  ["a subclass of Error", new TypeError("Example is not a function")],
  ["a subclass with its own name", new Named("2 failed")],
  ["nothing: an empty string", ""],
  ["nothing: undefined", undefined],
  ["nothing: null", null],
  ["a number", 404],
  ["\"Error\" alone", "Error"],
  ["\"Error:\" inside, not first", "warframe.market is unreachable: Network Error: Example"],
];

test("each place says what it said, for every sample, by the form it used", () => {
  for (const [form, old] of Object.entries(OLD) as [keyof typeof OLD, (e: unknown) => string][]) {
    const differ = SAMPLES.filter(([, e]) => NOW[form](e) !== old(e)).map(([name]) => name);
    // The ten one-space places now take any spacing off, as the thirty others did: they differ
    // only where something other than one space follows "Error:".
    const want = form === "oneSpace" ? ["odd spacing after \"Error:\"", "no space after \"Error:\"", "a line break after \"Error:\"", "an Error whose message starts with a space"] : [];
    assert.deepEqual(differ, want, form);
  }
});

test("where the old forms agree, the new rule gives the same words", () => {
  for (const [name, e] of SAMPLES) {
    const words = new Set(Object.values(OLD).map((f) => f(e)));
    if (words.size === 1) for (const f of Object.values(NOW)) assert.equal(f(e), [...words][0], name);
  }
});

test("where they differ, the words each gives", () => {
  // By spacing only: what the one-space form left, and what every place now says.
  const spacing: [unknown, string, string][] = [
    ["Error:   Example spaced", "  Example spaced", "Example spaced"],
    ["Error:Example", "Error:Example", "Example"],
    ["Error:\nExample", "Error:\nExample", "Example"],
    [new Error(" Example"), " Example", "Example"],
  ];
  for (const [e, was, now] of spacing) {
    assert.equal(OLD.oneSpace(e), was);
    assert.equal(errorText(e), now);
  }
  // By more than spacing: the message-first places read only the message, as they did, and the
  // others the whole text, as they did. Neither changes.
  const kept: [unknown, string, string][] = [
    [new TypeError("Example is not a function"), "TypeError: Example is not a function", "Example is not a function"],
    [new Named("2 failed"), "JobError: 2 failed", "2 failed"],
    [new Error(""), "Error", ""],
    [new Error("Error: Example"), "Error: Example", "Example"],
  ];
  for (const [e, whole, message] of kept) {
    assert.equal(NOW.anySpacing(e), whole);
    assert.equal(NOW.messageFirst(e), message);
  }
});

test("on a string it is the one replace the patterns' readers used, and nothing more", () => {
  // core/soldOut.ts and core/marketErrors.ts read a Sold's verdict and the +rep words after this
  // step: no trim and no cut here, so their own trim and patterns see what they saw.
  for (const s of ["", " ", "Error: ", "Error:  x ", " Error: x", "x.", "warframe.market asked us to wait until 1795744859843", "Error: warframe.market rejected the request: 403 Example\n"])
    assert.equal(errorText(s), s.replace(/^Error:\s*/, ""), JSON.stringify(s));
});

/** Every .ts and .svelte file under src/. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? sources(p) : /\.(ts|svelte)$/.test(n) ? [p] : [];
  });
}

test("no place writes its own: the only \"Error:\" strip is the helper's", () => {
  const src = fileURLToPath(new URL("../src", import.meta.url));
  const strips = sources(src).flatMap((p) => (readFileSync(p, "utf8").match(/\/\^Error\b/g) ?? []).map(() => p.slice(src.length + 1)));
  assert.deepEqual(strips, ["lib/core/errorText.ts"]);
  // The four places that read an Error's message pass it in, so they say what they said.
  for (const p of ["App.svelte", "lib/job.svelte.ts", "lib/updates.svelte.ts", "lib/ui/RivenSoldBand.svelte"])
    assert.ok(readFileSync(join(src, p), "utf8").includes("errorText(e instanceof Error ? e.message : e)"), p);
});
