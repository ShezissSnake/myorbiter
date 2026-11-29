// Holds docs/architecture.md (the overview) to the code it describes: every file it names is in
// the repository, its table of hosts is the hosts the code asks, and a few of its plain claims
// (pages and their files, the bridge's commands) still hold. Reads files only; asks no host.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const DOC = "docs/architecture.md";
const text = readFileSync(join(ROOT, DOC), "utf8");
const lines = text.split(/\r?\n/);
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

/** Endings that make a word a file name. Anything else needs a `/` to count as a path. */
const EXTENSIONS = /\.(ts|svelte|rs|json|md|toml|mjs|js|sh|webp|png|svg|yml|yaml|log|sqlite3|lock|html|css|pid)$/;

/** A name given without its folder is looked for in these, the folders the overview writes from
 *  (`lib.rs` in the data crate or in `src-tauri/src`, `core/drift.ts` from `src/lib`, `bin/dump.rs`
 *  from the data crate's `src`). A short name is held weakly: it is found if any of these has it. */
const BASES = ["", "src/", "src/lib/", "src/lib/core/", "src/lib/tabs/", "src-tauri/", "src-tauri/src/", "crates/myorbiter-data/src/"];

/** Names the overview gives that are, on purpose, not files of the repository. Each must still be
 *  in the overview: a name dropped from it is dropped from here too. */
const NOT_IN_REPOSITORY = new Map<string, string>([
  // TennoScope's data folder and the game's log, on the player's machine.
  ["tennoscope.sqlite3", "TennoScope's database, in its data folder"],
  ["collection-prices.json", "TennoScope's prices, in its data folder"],
  ["catalog/*.json", "TennoScope's catalogs, in its data folder"],
  ["EE.log", "the game's own log"],
  // The runtime folder shared with TennoScope.
  ["tennoscope-status.json", "written by TennoScope at run time"],
  ["tennoscope-reward-screen.json", "written by TennoScope at run time"],
  ["orbiter-reward-pick.json", "written by MyOrbiter at run time"],
  ["orbiter-overlay.json", "written by MyOrbiter at run time"],
  ["orbiter-riven-cycle.json", "written by MyOrbiter at run time"],
  ["orbiter-relics.json", "written by MyOrbiter at run time"],
  ["orbiter-presence.json", "written by MyOrbiter at run time"],
  ["orbiter-tennoscope.pid", "written by MyOrbiter at run time: the TennoScope it started"],
  // MyOrbiter's own config and cache folders.
  ["settings.json", "the player's settings, in the config folder"],
  ["worldstate.json", "the world state kept in the cache folder"],
  // Made by a build, not kept in the repository.
  ["../vendor/tennoscope/", "TennoScope's built program, put there by the build scripts"],
  ["tennoscope/target/release/tennoscope", "TennoScope built in a development checkout"],
  // The player's own data, git-ignored.
  ["/dev-*.json", "the browser's stand-in reads, the player's own files"],
  ["public/dev-*.json", "the player's own files, git-ignored"],
  // Not a path: an npm package.
  ["@tauri-apps/api", "an npm package"],
]);

/** Runtime and config names the overview gives, which the code must still use (as a string). */
const NAMED_IN_CODE = ["tennoscope-status.json", "tennoscope-reward-screen.json", "orbiter-reward-pick.json", "orbiter-overlay.json",
  "orbiter-riven-cycle.json", "orbiter-relics.json", "orbiter-presence.json", "orbiter-tennoscope.pid", "worldstate.json", "settings.json", "collection-prices.json", "tennoscope.sqlite3"];

type Named = { name: string; line: number };

/** Every path-shaped word of the overview, with its line: backticked words in the text, words of
 *  the diagrams' labels, and the targets of its links (those last are checked from `docs/`). */
function namedPaths(): { words: Named[]; links: Named[] } {
  const words: Named[] = [];
  const links: Named[] = [];
  let mermaid = false;
  lines.forEach((raw, i) => {
    const line = i + 1;
    if (raw.startsWith("```")) {
      mermaid = raw.startsWith("```mermaid");
      return;
    }
    if (mermaid) {
      for (const [, label] of raw.matchAll(/"([^"]*)"/g))
        for (const word of label.split(/[\s,:()]+/)) if (pathShaped(word)) words.push({ name: word, line });
      return;
    }
    for (const [, target] of raw.matchAll(/\]\(([^)\s]+)\)/g)) if (!/^[a-z]+:/.test(target) && !target.startsWith("#")) links.push({ name: target.replace(/#.*$/, ""), line });
    for (const [, inner] of raw.matchAll(/`([^`]+)`/g)) {
      // `<walkthrough id>` and `<page>` stand for any name: read as `*`.
      const word = inner.replace(/<[\w ]+>/g, "*");
      if (pathShaped(word)) words.push({ name: word, line });
    }
  });
  return { words, links };
}

function pathShaped(word: string): boolean {
  // Not an ending alone (`.rs`), not a number.
  if (!/^[\w.@*/-]+$/.test(word) || /^\.\w+$/.test(word) || /^[\d.]+$/.test(word)) return false;
  return EXTENSIONS.test(word) || word.includes("/");
}

/** The repository entries a pattern (`*` within one folder name) matches, from `base`. */
function glob(base: string, pattern: string): string[] {
  let found = [base];
  for (const part of pattern.split("/").filter(Boolean)) {
    if (!part.includes("*")) {
      found = found.map((f) => join(f, part)).filter((f) => existsSync(join(ROOT, f)));
      continue;
    }
    const re = new RegExp(`^${part.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
    found = found.flatMap((f) => {
      const dir = join(ROOT, f);
      if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
      return readdirSync(dir).filter((n) => re.test(n)).map((n) => join(f, n));
    });
  }
  return found;
}

/** Whether a name the overview gives is there: as written, from one of the bases, or (a module
 *  named without its ending, as in `core/listGuard` or `ui/soon`) with the ending an import leaves out. */
function resolves(name: string): boolean {
  const forms = EXTENSIONS.test(name) || name.endsWith("/") ? [name] : [name, `${name}.ts`, `${name}.svelte`, `${name}.svelte.ts`];
  return BASES.some((base) => forms.some((form) => glob(base, form).length > 0));
}

test("every file the overview names is in the repository", () => {
  const { words, links } = namedPaths();
  const checked = words.filter((w) => !NOT_IN_REPOSITORY.has(w.name));
  assert.ok(checked.length > 200, `the overview's file names were found (${checked.length})`);
  const missing = checked.filter((w) => !resolves(w.name)).map((w) => `${DOC}:${w.line}: \`${w.name}\` is not in the repository\n    ${lines[w.line - 1].trim()}`);
  assert.deepEqual(missing, [], `\n${missing.join("\n")}`);

  assert.ok(links.length >= 5, "the overview's links were found");
  const broken = links.filter((l) => !existsSync(normalize(join(ROOT, dirname(DOC), l.name)))).map((l) => `${DOC}:${l.line}: the link to ${l.name} leads nowhere`);
  assert.deepEqual(broken, [], `\n${broken.join("\n")}`);
});

test("the names the overview gives that are not files are still in it, and the code still uses the runtime ones", () => {
  const named = new Set(namedPaths().words.map((w) => w.name));
  const gone = [...NOT_IN_REPOSITORY.keys()].filter((n) => !named.has(n));
  assert.deepEqual(gone, [], "no longer in the overview: drop from NOT_IN_REPOSITORY");
  for (const n of NAMED_IN_CODE) assert.ok(NOT_IN_REPOSITORY.has(n), n);

  const sources = [...rustFiles("src-tauri/src"), ...rustFiles("crates/myorbiter-data/src"), "src/lib/backend.ts"].map(read).join("\n");
  const unused = NAMED_IN_CODE.filter((n) => !sources.includes(`${n}"`));
  assert.deepEqual(unused, [], "the overview names files the code no longer uses");
});

function rustFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".rs")).map((f) => join(dir, f));
}

/** The string literals of a Rust file, leaving out comments and the items marked `#[cfg(test)]`
 *  (the tests' addresses are made up, or local). A marked item ends at the brace that closes it,
 *  or at a `;` or `,` before it opens one. Braces inside strings and characters are not counted. */
function rustStrings(path: string): string[] {
  const src = read(path);
  const found: string[] = [];
  let depth = 0;
  let skip: { from: number; opened: boolean } | null = null;
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (src.startsWith("//", i)) {
      i = src.indexOf("\n", i) < 0 ? src.length : src.indexOf("\n", i);
    } else if (src.startsWith("/*", i)) {
      i = src.indexOf("*/", i + 2) + 2;
    } else if (/^b?r#*"/.test(src.slice(i, i + 8)) && !/\w/.test(src[i - 1] ?? "")) {
      const [open] = /^b?r(#*)"/.exec(src.slice(i, i + 8))!;
      const close = `"${open.replace(/^b?r/, "").slice(0, -1)}`;
      const end = src.indexOf(close, i + open.length);
      if (!skip) found.push(src.slice(i + open.length, end));
      i = end + close.length;
    } else if (c === '"') {
      let j = i + 1;
      while (src[j] !== '"') j += src[j] === "\\" ? 2 : 1;
      if (!skip) found.push(src.slice(i + 1, j));
      i = j + 1;
    } else if (c === "'" && (src[i + 1] === "\\" || src[i + 2] === "'")) {
      // A character ('{', '\n', b'}'), not a lifetime.
      i = src.indexOf("'", src[i + 1] === "\\" ? i + 3 : i + 2) + 1;
    } else {
      if (!skip && src.startsWith("#[cfg(test)]", i)) {
        skip = { from: depth, opened: false };
        i += "#[cfg(test)]".length;
        continue;
      }
      if (c === "{") {
        depth++;
        if (skip) skip.opened = true;
      } else if (c === "}") {
        depth--;
        if (skip?.opened && depth === skip.from) skip = null;
      } else if ((c === ";" || c === ",") && skip && !skip.opened && depth === skip.from) skip = null;
      i++;
    }
  }
  assert.equal(depth, 0, `${path}: read to its end with its braces matched`);
  assert.equal(skip, null, `${path}: a #[cfg(test)] item never ended, so the literals after it would go unread`);
  return found;
}

/** A host as the overview writes one, and as the code gives one in an address. */
const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/** The hosts the code asks. Three places: the addresses written in the Rust app's and the data
 *  crate's code (each request MyOrbiter makes is built there, `crate::request`), the window's own
 *  CSP (every directive), and the updater's endpoints in `tauri.conf.json`. The sites links may open
 *  (`link.rs`, `core/links.ts`) are another list, held by `tests/links.test.ts`: `link.rs` gives
 *  them as names, not addresses, so it adds nothing here. */
function codeHosts(): Map<string, string[]> {
  const hosts = new Map<string, string[]>();
  const add = (host: string, where: string) => {
    if (!HOST.test(host) || host === "localhost" || host.endsWith(".localhost") || /^[\d.]+$/.test(host)) return;
    hosts.set(host, [...(hosts.get(host) ?? []), where]);
  };
  for (const file of [...rustFiles("src-tauri/src"), ...rustFiles("crates/myorbiter-data/src")])
    for (const literal of rustStrings(file))
      for (const [, host] of literal.matchAll(/\b(?:https?|wss?):\/\/([A-Za-z0-9.-]+)/g)) add(host.toLowerCase(), file);
  const conf = JSON.parse(read("src-tauri/tauri.conf.json"));
  for (const [directive, sources] of Object.entries(conf.app.security.csp as Record<string, string>))
    for (const source of sources.split(/\s+/)) {
      const m = /^(?:https?|wss?):\/\/([^/:]+)/.exec(source);
      if (m) add(m[1], `tauri.conf.json ${directive}`);
    }
  for (const endpoint of conf.plugins.updater.endpoints as string[]) add(new URL(endpoint).hostname, "tauri.conf.json updater");
  return hosts;
}

/** The table under "How a host is asked": its rows, the hosts in the first column, the files in the second. */
function overviewHosts(): { host: string; line: number; askedBy: string[] }[] {
  const start = lines.findIndex((l) => l === "### How a host is asked");
  assert.ok(start > 0, "the overview has its part on how a host is asked");
  const head = lines.findIndex((l, i) => i > start && l.startsWith("| Host |"));
  assert.ok(head > start, "that part has its table");
  const rows: { host: string; line: number; askedBy: string[] }[] = [];
  for (let i = head + 2; i < lines.length && lines[i].startsWith("|"); i++) {
    const [first, second] = lines[i].split("|").slice(1, 3);
    const named = [...first.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
    const askedBy = [...second.matchAll(/`([^`]+)`/g)].map((m) => m[1]).filter(pathShaped);
    assert.ok(named.length > 0 && named.every((h) => HOST.test(h)), `${DOC}:${i + 1}: a row of the hosts table names its hosts, and only hosts\n    ${lines[i]}`);
    for (const host of named) rows.push({ host, line: i + 1, askedBy });
  }
  return rows;
}

test("the overview's table of hosts is the hosts the code asks, both ways", () => {
  const code = codeHosts();
  const doc = overviewHosts();
  assert.ok(code.size >= 10 && doc.length >= 10, `both lists were found (code ${code.size}, overview ${doc.length})`);
  const docHosts = new Set(doc.map((r) => r.host));
  const onlyInDoc = doc.filter((r) => !code.has(r.host)).map((r) => `${DOC}:${r.line}: \`${r.host}\` is in the overview, and the code asks no such host\n    ${lines[r.line - 1].trim()}`);
  const onlyInCode = [...code].filter(([h]) => !docHosts.has(h)).map(([h, where]) => `\`${h}\` is asked by ${[...new Set(where)].join(", ")}, and the overview's table of hosts (${DOC}:${doc[0].line}) does not list it`);
  assert.deepEqual([...onlyInDoc, ...onlyInCode], [], `\n${[...onlyInDoc, ...onlyInCode].join("\n")}`);
});

test("each host in the overview is written in a file its row names", () => {
  for (const row of overviewHosts()) {
    assert.ok(row.askedBy.length > 0, `${DOC}:${row.line}: the row names the files that ask ${row.host}`);
    const found = row.askedBy.some((name) =>
      BASES.some((base) => glob(base, name).some((f) => statSync(join(ROOT, f)).isFile() && read(f).toLowerCase().includes(row.host))),
    );
    assert.ok(found, `${DOC}:${row.line}: none of ${row.askedBy.join(", ")} holds ${row.host}\n    ${lines[row.line - 1].trim()}`);
  }
});

/** Each page App.svelte draws, with the file it loads: `{#snippet pX()}{#await loadY(...)...pageError("id"...`
 *  and `const loadY = once(() => import("./lib/tabs/File.svelte"))`. */
function pageFiles(): Map<string, string> {
  const app = read("src/App.svelte");
  const loaders = new Map([...app.matchAll(/const (load\w+) = once\(\(\) => import\("\.\/lib\/tabs\/(\w+)\.svelte"\)\)/g)].map((m) => [m[1], m[2]]));
  const pages = new Map<string, string>();
  for (const [, loader, id] of app.matchAll(/\{#snippet p\w+\(\)\}\{#await (load\w+)\(lazyTry\)\}.*?pageError\("(\w+)"/g)) {
    const file = loaders.get(loader);
    assert.ok(file, `${loader} imports a page`);
    pages.set(id, file);
  }
  return pages;
}

test("page ids and their files differ in the three places the overview names, and lazyPages leaves out Rivens and Builds", () => {
  const pages = pageFiles();
  assert.ok(pages.size >= 15, `the pages were found (${pages.size})`);
  const differ = Object.fromEntries([...pages].filter(([id, file]) => file.toLowerCase() !== id).sort());
  // "Page ids and files differ in three places: `market` is `Orders.svelte`, `browse` is `Market.svelte`, `mission` is `InMission.svelte`."
  const said = /differ in\s+(\w+) places: `market` is `Orders\.svelte`, `browse` is `Market\.svelte`, `mission` is\s+`InMission\.svelte`/.exec(text.replace(/\n\s*/g, " "));
  assert.ok(said, "the overview still says which page ids differ from their files");
  assert.deepEqual(differ, { browse: "Market", market: "Orders", mission: "InMission" });
  assert.equal(said[1], "three");

  const block = /const lazyPages\b[^\n]* = \{([^}]*)\}/.exec(read("src/App.svelte"));
  assert.ok(block, "App.svelte has lazyPages");
  const warmed = [...block[1].matchAll(/(\w+):/g)].map((m) => m[1]).sort();
  assert.match(text, /`lazyPages` \(the idle warm-up; Rivens and Builds have none\)/);
  assert.deepEqual(warmed, [...pages.keys()].filter((id) => id !== "rivens" && id !== "builds").sort());
});

test("every command backend.ts invokes is in generate_handler!, and every command there is invoked", () => {
  // Section 1: the bridge is the one place the page calls Rust.
  const called = new Set([...read("src/lib/backend.ts").matchAll(/\binvoke\b[^(\n]*\(\s*"(\w+)"/g)].map((m) => m[1]));
  const list = /generate_handler!\[([^\]]*)\]/.exec(read("src-tauri/src/lib.rs"));
  assert.ok(list, "lib.rs registers its commands with generate_handler!");
  const registered = new Set(list[1].replace(/\/\/.*$/gm, "").split(/[\s,]+/).filter(Boolean).map((p) => p.split("::").pop()!));
  assert.ok(called.size >= 60 && registered.size >= 60, `both lists were found (${called.size}, ${registered.size})`);
  assert.deepEqual([...called].filter((c) => !registered.has(c)).sort(), [], "invoked, and no such command");
  assert.deepEqual([...registered].filter((c) => !called.has(c)).sort(), [], "a command the page never invokes");
  assert.match(text, /Every name it passes to `invoke` is a command in `generate_handler!`/);
});
