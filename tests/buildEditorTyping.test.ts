// The build editor while the player types (BuildEditor.svelte and ModGrid.svelte, mounted on the
// stand-in DOM of support/dom.ts): a name is checked as it is typed, with the names it could become
// listed under it; Save names the slot that is wrong and goes to it; the preview marks a name it
// left out; capacity and Forma stand beside Save and follow the typing; Tags and Note fold.
import "./support/dom";
import { flush, settle } from "./support/runes";
import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel } from "../src/lib/core/model";
import type { Bundle } from "../src/lib/core/types";
import { sanitizeBuilds, tierOf, type Build } from "../src/lib/core/builds";
import { clientComponentHooks } from "./support/client-component-hooks";
import type { Element } from "./support/dom";

const EDITOR = new URL("../src/lib/ui/builds/BuildEditor.svelte", import.meta.url).href;
const HARNESS = new URL("./buildEditorTyping.virtual.svelte", import.meta.url).href;
registerHooks(clientComponentHooks({ [HARNESS]: `<script module lang="ts">
  export { mount, unmount } from "svelte";
</script>
<script lang="ts">
  import BuildEditor from "${EDITOR}";
  let { editor }: { editor: any } = $props();
</script>
<BuildEditor {...editor} />
` }));

// What a browser has and the stand-in lacks (as in twoAuraSlotsShown.test.ts), and a focus that is kept.
Object.assign(globalThis, { HTMLMediaElement: class {}, MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } } });
const { document, Element: StandIn } = await import("./support/dom");
Object.assign(StandIn.prototype, {
  animate: () => ({ cancel() {}, finish() {}, currentTime: 0, startTime: 0, effect: null, onfinish: null }),
  focus(this: Element) { document.activeElement = this as never; },
  select() {},
});
Object.defineProperty(StandIn.prototype, "options", { get(this: Element) { return this.findAll((e) => e.localName === "option"); } });
Object.assign(document, { documentElement: document.createElement("html"), getElementById: () => null });
const { default: Wrapper, mount, unmount } = (await import(HARNESS)) as { default: unknown; mount: (c: unknown, o: unknown) => object; unmount: (c: object) => void };

const demo = JSON.parse(readFileSync(new URL("../demo/dev-bundle.json", import.meta.url), "utf8")) as Bundle;
const model = buildModel(demo);
const rhino = demo.catalog.find((c) => c.name === "Rhino Prime" && c.category === "Warframes")!;
const pathOf = (name: string) => demo.catalog.find((c) => c.name === name && c.category === "Mods" && !/\/(Beginner|Intermediate|PvPMods)\//.test(c.uniqueName))!.uniqueName;
const blank = (extra: Partial<Build> = {}): Build => sanitizeBuilds([{ id: "b1", item: rhino.uniqueName, kind: "warframe", mods: Array(8).fill(null), arcanes: [], shards: [], source: "mine", importedAt: 1, ...extra }])[0];

type Field = Element & { value: string };
interface Ed {
  root: Element;
  saved: Build[];
  field: (label: string, what?: string) => Field;
  /** Types it, as each key would leave it: the field keeps the cursor. */
  type: (label: string, text: string) => void;
  /** Leaves the field, as Tab or a click elsewhere does. */
  leave: (label: string) => void;
  key: (label: string, key: string) => void;
  press: (re: RegExp) => Promise<void>;
  matches: () => string[];
  row: (label: string) => string;
  foot: () => string;
  tiles: () => string[];
}
const words = (e: Element) => e.textContent.replace(/\s+/g, " ").trim();
const has = (e: Element, c: string) => e.className.split(" ").includes(c);

async function edit(build: Build, look: (e: Ed) => void | Promise<void>) {
  document.activeElement = null;
  const root = document.body.appendChild(document.createElement("div")) as unknown as Element;
  const saved: Build[] = [];
  const handle = mount(Wrapper, { target: root, props: { editor: { model, item: rhino, kind: "warframe", build, copy: false, onsave: (b: Build) => saved.push(b), onclose: () => {} } } });
  await settle();
  flush();
  const field = (label: string, what = label.startsWith("Arcane") ? "arcane name" : "mod name") => {
    const f = root.findAll((e) => e.localName === "input" && e.getAttribute("aria-label") === `${label}: ${what}`)[0] as Field;
    assert.ok(f, `the ${label} field`);
    return f;
  };
  const fire = (label: string, type: string, more = {}) => {
    field(label).dispatchEvent({ type, ...more } as never);
    flush();
  };
  try {
    await look({
      root, saved, field,
      type(label, text) {
        field(label).value = text;
        fire(label, "input");
      },
      leave(label) {
        fire(label, "change");
        fire(label, "blur");
      },
      key: (label, key) => fire(label, "keydown", { key }),
      async press(re) {
        const b = root.findAll((e) => e.localName === "button" && re.test(words(e)))[0];
        assert.ok(b, `a button ${re}`);
        b.dispatchEvent({ type: "click" } as never);
        flush();
        await settle();
        flush();
      },
      matches: () => root.findAll((e) => e.getAttribute("role") === "option").map(words),
      row: (label) => words(root.findAll((e) => has(e, "slotrow") && e.findAll((x) => x === field(label)).length > 0)[0]),
      foot: () => words(root.findAll((e) => has(e, "end"))[0]),
      tiles: () => root.findAll((e) => has(e, "slot")).map(words),
    });
  } finally {
    unmount(handle);
    root.remove();
  }
}

test("a name typed in part lists what it could become, and isn't called wrong yet", async () => {
  await edit(blank(), (e) => {
    e.type("Slot 1", "stretc");
    assert.deepEqual(e.matches(), ["Stretch", "Archon Stretch"]);
    assert.doesNotMatch(e.row("Slot 1"), /not found/i);
    assert.equal(e.field("Slot 1").value, "stretc", "what is typed is left as typed");
  });
});

test("a whole name is placed while it is typed: the preview and the capacity follow at once", async () => {
  await edit(blank(), (e) => {
    const none = e.foot();
    assert.match(none, /Capacity 0\/30/);
    e.type("Slot 1", "vitality");
    assert.equal(e.field("Slot 1").value, "vitality", "the text isn't rewritten under the cursor");
    assert.ok(e.tiles().some((t) => /Vitality/.test(t)), "in the preview");
    assert.doesNotMatch(e.foot(), /Capacity 0\//);
    e.leave("Slot 1");
    assert.equal(e.field("Slot 1").value, "Vitality", "written as the game does once the field is left");
  });
});

test("a name nothing fits is called out while it is typed, with the close ones to pick", async () => {
  await edit(blank(), async (e) => {
    e.type("Slot 1", "Vitalitty");
    assert.match(e.row("Slot 1"), /Not found\./);
    await e.press(/^Vitality$/);
    assert.equal(e.field("Slot 1").value, "Vitality");
    assert.doesNotMatch(e.row("Slot 1"), /Not found/);
  });
});

test("a name for another slot or other gear is called out while it is typed", async () => {
  await edit(blank(), (e) => {
    e.type("Slot 1", "Steel Charge");
    assert.match(e.row("Slot 1"), /An aura: it goes in the aura slot\./);
    e.type("Slot 1", "Serration");
    assert.match(e.row("Slot 1"), /not Rhino Prime\./);
  });
});

test("Enter takes the match marked, the arrows move it, Escape closes the list and nothing else", async () => {
  await edit(blank(), (e) => {
    e.type("Slot 1", "vital");
    const list = e.matches();
    assert.ok(list.length > 1, "several names have it");
    e.key("Slot 1", "ArrowDown");
    e.key("Slot 1", "Enter");
    assert.equal(e.field("Slot 1").value, list[1]);
    assert.deepEqual(e.matches(), []);
    e.type("Slot 2", "stre");
    e.key("Slot 2", "Escape");
    assert.deepEqual(e.matches(), []);
    assert.doesNotMatch(e.foot(), /Discard/, "the editor doesn't take it as leaving");
  });
});

test("an empty slot lists every name it takes on the down arrow, and Enter alone takes none", async () => {
  await edit(blank(), (e) => {
    e.key("Aura", "ArrowDown");
    assert.ok(e.matches().includes("Steel Charge"));
    assert.ok(!e.matches().includes("Vitality"));
    e.key("Aura", "Enter");
    assert.equal(e.field("Aura").value, "");
  });
});

test("the click that puts the cursor in an empty slot lists nothing over the next ones; a second one lists all", async () => {
  await edit(blank(), (e) => {
    const click = () => {
      e.field("Slot 1").dispatchEvent({ type: "pointerdown" } as never);
      e.field("Slot 1").focus();
      e.field("Slot 1").dispatchEvent({ type: "click" } as never);
      flush();
    };
    click();
    assert.deepEqual(e.matches(), []);
    click();
    assert.ok(e.matches().includes("Vitality"));
  });
});

test("a partial name left behind is not found; the slot, not only a count, is named by Save", async () => {
  await edit(blank(), async (e) => {
    e.type("Slot 3", "stretc");
    e.leave("Slot 3");
    assert.match(e.row("Slot 3"), /Not found\./);
    assert.match(e.foot(), /Slot 3 to fix/);
  });
});

test("Save with a wrong name saves nothing, says which slot and what is wrong, and goes to it", async () => {
  await edit(blank(), async (e) => {
    e.type("Slot 2", "Vitality");
    e.leave("Slot 2");
    e.type("Slot 5", "Blorp");
    e.leave("Slot 5");
    e.type("Arcane 1", "Nonsense");
    e.leave("Arcane 1");
    assert.match(e.foot(), /Slot 5 and Arcane 1 to fix/);
    await e.press(/^Save$/);
    assert.equal(e.saved.length, 0);
    assert.match(e.foot(), /Slot 5: “Blorp” wasn't found/);
    assert.equal(document.activeElement, e.field("Slot 5"), "the cursor is in it");
    e.type("Slot 5", "");
    e.type("Arcane 1", "");
    await e.press(/^Save$/);
    assert.equal(e.saved.length, 1);
  });
});

test("Save finds a mod a saved build has in the wrong slot, and goes to it", async () => {
  await edit(blank({ exilus: { path: pathOf("Vitality") } }), async (e) => {
    await e.press(/^Save$/);
    assert.equal(e.saved.length, 0);
    assert.match(e.foot(), /Exilus: “Vitality” is not an exilus mod/);
    assert.equal(document.activeElement, e.field("Exilus"));
  });
});

test("a Helminth ability without the one it replaces is named by Save too, and marked in the preview", async () => {
  await edit(blank(), async (e) => {
    const by = (label: string) => e.root.findAll((x) => x.getAttribute("aria-label") === label)[0] as Field;
    by("Helminth ability").value = "Nourish";
    by("Helminth ability").dispatchEvent({ type: "input" } as never);
    flush();
    assert.match(e.foot(), /Helminth to fix/);
    assert.match(words(e.root.findAll((x) => has(x, "helm"))[0]), /Nourish.*left out/i);
    await e.press(/^Save$/);
    assert.equal(e.saved.length, 0);
    assert.match(e.foot(), /Helminth: say which ability it replaces/);
    assert.equal(document.activeElement, by("Ability it replaces"));
  });
});

test("the preview marks a name it left out, in its own slot, and an arcane beside the ones it has", async () => {
  await edit(blank(), (e) => {
    e.type("Slot 2", "Blorp");
    e.type("Arcane 1", "Nonsense");
    e.leave("Arcane 1");
    e.type("Arcane 2", "Arcane Grace");
    e.leave("Arcane 2");
    const mods = e.root.findAll((x) => has(x, "mods"))[0].children.map(words);
    assert.match(mods[1], /Blorp.*left out/i);
    assert.doesNotMatch(mods.filter((_, i) => i !== 1).join(" "), /left out/i);
    const arcs = e.root.findAll((x) => has(x, "arc")).map(words);
    assert.equal(arcs.length, 2);
    assert.match(arcs[0], /Grace/);
    assert.match(arcs[1], /Nonsense.*left out/i);
  });
});

test("capacity beside Save says what it doesn't count", async () => {
  await edit(blank(), (e) => {
    e.type("Slot 1", "Blorp");
    assert.match(e.foot(), /1 name not counted/);
    e.type("Slot 1", "Vitality");
    assert.doesNotMatch(e.foot(), /not counted/);
  });
});

test("capacity and Forma beside Save are the ones the saved build's card shows", async () => {
  const mods = ["Primed Continuity", "Vitality", "Transient Fortitude", "Blind Rage", "Primed Flow", "Stretch", "Streamline", "Overextended"].map((n) => ({ path: pathOf(n) }));
  const b = blank({ mods });
  const t = tierOf(b, rhino, model.catalogByUnique);
  assert.ok(t.forma > 0 && t.catalyst, "a build that takes Forma and a Reactor");
  await edit(b, (e) => {
    assert.ok(e.foot().includes(`Capacity ${t.drain}/${t.capacity}`), e.foot());
    assert.ok(e.foot().includes(`${t.forma} Forma`));
    assert.match(e.foot(), /Reactor/);
    for (const s of ["Slot 1", "Slot 3", "Slot 4", "Slot 5", "Slot 8"]) e.type(s, "");
    assert.match(e.foot(), /No Forma/);
  });
});

test("the same mod twice is called out, and put right when the other slot lets go of it", async () => {
  await edit(blank(), async (e) => {
    e.type("Slot 1", "Vitality");
    e.leave("Slot 1");
    e.type("Slot 2", "Vitality");
    e.leave("Slot 2");
    assert.match(e.row("Slot 2"), /Already in Slot 1\./);
    e.type("Slot 1", "");
    assert.doesNotMatch(e.row("Slot 2"), /Already/);
    await e.press(/^Save$/);
    assert.equal(e.saved[0].mods[1]?.path, pathOf("Vitality"));
    assert.equal(e.saved[0].mods[0], null);
  });
});

test("Tags and Note are folded, say what they hold, and open on a press", async () => {
  await edit(blank({ tags: ["DPS", "Solo"], note: "For Steel Path" }), async (e) => {
    const area = () => e.root.findAll((x) => x.localName === "textarea").length;
    const picks = () => e.root.findAll((x) => has(x, "tagpick")).length;
    assert.equal(picks() + area(), 0);
    const folds = e.root.findAll((x) => has(x, "foldb"));
    assert.deepEqual(folds.map((f) => f.getAttribute("aria-expanded")), ["false", "false"]);
    assert.match(words(folds[0]), /Tags.*DPS, Solo/);
    assert.match(words(folds[1]), /Note.*For Steel Path/);
    await e.press(/Tags/);
    assert.equal(picks(), 1);
    await e.press(/Note/);
    assert.equal(area(), 1);
    await e.press(/^Save$/);
    assert.deepEqual([e.saved[0].tags, e.saved[0].note], [["DPS", "Solo"], "For Steel Path"]);
  });
});

test("the row with Save is outside what scrolls", async () => {
  const src = readFileSync(new URL("../src/lib/ui/builds/BuildEditor.svelte", import.meta.url), "utf8");
  const css = src.slice(src.indexOf("<style>"));
  assert.doesNotMatch(css.match(/\.dialog \{[^}]*\}/)![0], /overflow: auto/);
  assert.match(css.match(/\.cols \{[^}]*\}/)![0], /overflow: auto/);
  await edit(blank(), (e) => {
    const cols = e.root.findAll((x) => has(x, "cols"))[0];
    assert.equal(cols.findAll((x) => has(x, "end")).length, 0);
  });
});
