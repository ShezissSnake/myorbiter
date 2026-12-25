// A private chat that opens in game: the log doesn't say who wrote first, so no text says it, and
// every text that names a player keeps the name out of a bug report, known to MyOrbiter or not.

import "./support/runes";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chatNotice, chatWith } from "../src/lib/core/privateChats";
import { hideNames, redact } from "../src/lib/core/redact";
import { NOTICE_KINDS } from "../src/lib/notices";

const TAIL = "You have 5 listings up on warframe.market";
const REP = "12 reputation on warframe.market";
/** A notification as App.svelte's `tell` writes it into the log. */
const logged = (n: { title: string; body: string }) => `[2026-11-04][10:00:10][notice][INFO] whispers: ${n.title}${n.body ? ` (${n.body.split("\n")[0].slice(0, 200)})` : ""}`;
/** Names as the game can give them, and odder ones: accents, other scripts, a mark first, a word the rules let through elsewhere. */
const NAMES = ["Kestrel", "Bryn_2", "Vex-mora.x", "_Ostra_", "-Quillon-", "Ørren", "Jo鈴木太郎", "uGpöNVX", "ex'vnbj", "Free", "The", "Buyer", "The.Kestrel", "X", "1234"];

test("one private chat: the title, the notification in the log and the last-copy line show no name", () => {
  for (const n of NAMES) {
    assert.equal(redact(chatWith([n])), "Private chat with [player]", n);
    for (const rest of [[REP, TAIL], ["Not on warframe.market", TAIL], ["", "Check your chat in game"]]) {
      const x = chatNotice([n], rest);
      assert.equal(redact(logged(x)), logged(x).replace(n, "[player]"), n);
      assert.equal(redact(`${x.title}\n${x.body}`), `Private chat with [player]\n${x.body}`, n);
    }
    // Logged once more with what became of the pop-up (App.svelte's noteOutcome).
    for (const what of ["Sent to the desktop", "Shown in the app"]) assert.equal(redact(`whispers: ${chatWith([n])} → ${what}`), `whispers: Private chat with [player] → ${what}`, n);
    const line = (who: string) => `${who}: hid Serration for 10 min, back after that if a newer inventory read still has it`;
    assert.equal(redact(line(chatWith([n]))), line("Private chat with [player]"), n);
  }
});

test("several private chats: every name goes, in the notification, the log and the last-copy line", () => {
  for (const a of NAMES)
    for (const b of NAMES) {
      const x = chatNotice([a, b, "Tamsel"], [TAIL]);
      assert.equal(x.title, "3 private chats opened");
      assert.equal(redact(x.body), `Private chats with [players] · ${TAIL}`, `${a}, ${b}`);
      assert.equal(redact(logged(x)), `[2026-11-04][10:00:10][notice][INFO] whispers: 3 private chats opened (Private chats with [players] · ${TAIL})`, `${a}, ${b}`);
      const line = (who: string) => `${who}: hid 3 last-copy listings (Serration, Khra, Serration) for 10 min, back after that if a newer inventory read still has it`;
      assert.equal(redact(line(chatWith([a, b]))), line("Private chats with [players]"), `${a}, ${b}`);
    }
  // More names than the log's line holds: cut inside one, wherever that falls, whatever the first is.
  for (const first of ["", ...NAMES]) for (let k = 0; k < 12; k++) {
    const many = [...(first ? [first] : []), "K".repeat(k + 1), ...Array.from({ length: 40 }, (_, i) => `Vexmora_${i}`)];
    const out = redact(logged(chatNotice(many, [TAIL])));
    assert.match(out, /whispers: 4[12] private chats opened \(Private chats with \[players\][, ]*\)$/, `${first}, ${k}`);
  }
});

test("a list the log cut at any spot shows no name, whatever the first is", () => {
  for (const first of NAMES) {
    const { title, body } = chatNotice([first, "Vexmora_1", "Tamsel"], [TAIL]);
    const names = "Private chats with ".length;
    for (let k = names + 1; k <= body.length; k++) {
      const out = redact(`whispers: ${title} (${body.slice(0, k)})`);
      assert.ok(out.startsWith("whispers: 3 private chats opened (Private chats with [players]"), `${k}: ${out}`);
      assert.doesNotMatch(out.replace("[players]", ""), /Vex|Tam/, `${k}: ${out}`);
    }
  }
});

test("a name hidden before the list is read doesn't end the list", () => {
  const known = { self: ["ExamplePlayer"], others: ["Kestrel"] };
  for (const hidden of ["Kestrel", "ExamplePlayer", "Kestrel.x", "0123456789abcdef", "Bryn-0123456789abcdef", "1234567890123456", "10.0.0.12"])
    for (const list of [[hidden, "Bryn_2", "Ostra"], ["Bryn_2", hidden, "Ostra"], ["Free", hidden, "Ostra"], [hidden, "Free", hidden]]) {
      const x = chatNotice(list, [TAIL]);
      assert.equal(redact(x.body, known), `Private chats with [players] · ${TAIL}`, x.body);
      assert.equal(redact(logged(x), known), `[2026-11-04][10:00:10][notice][INFO] whispers: 3 private chats opened (Private chats with [players] · ${TAIL})`, x.body);
      assert.equal(redact(`${chatWith(list)}: hid Serration for 10 min`, known), "Private chats with [players]: hid Serration for 10 min", x.body);
      assert.equal(redact(`I saw private chats with ${[hidden, "Bryn_2", "Ostra"].join(", ")} there`, known), "I saw private chats with [players] there", hidden);
    }
});

test("in the player's own words: a name goes, the sentence stays", () => {
  for (const [line, want] of [
    ["I got Private chat with Kestrel and then Orders froze", "I got Private chat with [player] and then Orders froze"],
    ["it says \"Private chat with Kestrel\" twice", "it says \"Private chat with [player]\" twice"],
    ["a private chat with a buyer hid my listings", "a private chat with a buyer hid my listings"],
    ["a private chat with The.Kestrel froze", "a private chat with [player] froze"],
    ["private chats with sellers don't show", "private chats with sellers don't show"],
    ["the notification says 3 private chats opened", "the notification says 3 private chats opened"],
    ["Private chats with Kestrel, smb://host/share", "Private chats with [players], smb://[host]/share"],
  ]) {
    assert.equal(redact(line), want, line);
    assert.equal(redact(want), want, `a second pass changes nothing: ${want}`);
    assert.ok(!hideNames(line).includes("Kestrel"), line);
  }
});

test("lines written before the new words still hide their names", () => {
  assert.equal(redact("whispers: Kestrel whispered you (12 reputation on warframe.market)"), "whispers: [player] whispered you (12 reputation on warframe.market)");
  assert.equal(redact("whispers: 2 people whispered you (Kestrel, Bryn · Check your chat in game)"), "whispers: 2 people whispered you ([players] · Check your chat in game)");
});

test("the notification and the last-copy line are made with those words, and nowhere is it said who wrote first", () => {
  const src = (f: string) => readFileSync(`src/${f}`, "utf8");
  assert.match(src("App.svelte"), /chatNotice\(recent\.map/);
  assert.match(src("App.svelte"), /chatNotice\(\[who\]/);
  assert.match(src("App.svelte"), /n\.title\.slice\(0, 80\)\} → \$\{outcomeText/, "the pop-up's log line, as tested above");
  assert.match(src("lib/lastCopyHiding.ts"), /mkt\.note\(`\$\{chatWith\(who\)\}: hid /);
  for (const f of ["App.svelte", "lib/lastCopyHiding.ts", "lib/notices.ts", "lib/backend.ts", "lib/NoticeChoices.svelte", "lib/SettingsSheet.svelte", "lib/SetupWizard.svelte", "lib/tabs/Orders.svelte", "lib/tabs/Guide.svelte", "lib/help/trade.ts", "lib/help/settings.ts", "lib/core/setupWizard.ts", "lib/core/automation.ts", "lib/core/lastCopy.ts", "lib/core/types.ts"])
    assert.doesNotMatch(src(f), /whispered you(?!, or you whispered them)|(?:someone|anyone|buyer) whispers|who whispered/i, f);
  const kind = NOTICE_KINDS.find((k) => k.kind === "whispers")!;
  assert.equal(kind.label, "A private chat opens");
  assert.match(kind.hint, /or you whispered them/);
});
