<script lang="ts">
  // A simple slot editor: type a mod or arcane into each slot, with its rank (empty: max). A name is
  // checked as it is typed: the ones it could become are listed under it (only what fits the slot),
  // and one MyOrbiter can't place says why, with suggestions to pick. Names are matched as the paste
  // reads them, the copy you hold preferred. Archon shards and the Helminth for warframes. The row
  // with Save stays at the bottom, with the capacity and Forma of the build as typed; Save with a
  // name left to fix says which slot and goes to it.
  import HelpMark from "../HelpMark.svelte";
  import { tick } from "svelte";
  import { scrim } from "../scrim";
  import type { Model } from "../../core/model";
  import type { CatalogItem } from "../../core/types";
  import { heldCount } from "../../core/model";
  import { checkTyped, fitsSlot, nameIndex, newBuildId, normName, SHARD_COLOURS, slotLayout, slotNames, suggest, tierOf, type Build, type BuildMod, type BuildShard, type GearKind, type ShardColour, type Unmatched } from "../../core/builds";
  import { opens, reveal, shade } from "../../motion";
  import { trap } from "../trap";
  import ModGrid from "./ModGrid.svelte";
  import { parseTags } from "../../core/buildsPage";
  import { basisFrom, editedInPlace, editorBuild, editorSlots, heldElsewhere, helminthFrom, leftOut, takesWords, toFix, wrongName } from "../../core/buildsPage";
  import { KNOWN_TAGS, TAG_FAMILIES } from "./tags";
  import { leaving } from "./leaving";

  let { model, item, kind, build, copy, onsave, onclose }: { model: Model; item: CatalogItem; kind: GearKind; build: Build; copy: boolean; onsave: (b: Build, was?: string) => void; onclose: () => void } = $props();

  type Role = "aura" | "exilus" | "stance" | "mod" | "arcane";
  interface Slot {
    key: string;
    role: Role;
    label: string;
    text: string;
    path: string | null;
    rank: number | null;
    problem: Unmatched | null;
    /** Its problem is only that another slot holds the same name: checked again when that one changes. */
    twice: boolean;
  }

  // The dialog edits one item's build: what it is is read once, as it opens.
  // svelte-ignore state_referenced_locally
  const layout = slotLayout(kind, item);
  // svelte-ignore state_referenced_locally
  const idx = nameIndex(model.catalogByUnique);
  const held = (p: string) => heldCount(model, p);
  const nameOf = (m: BuildMod | null | undefined) => (m ? (model.catalogByUnique.get(m.path)?.name ?? model.nameOf(m.path)) : "");

  // svelte-ignore state_referenced_locally
  let slots = $state<Slot[]>(editorSlots(build, layout).map(({ mod: m, ...s }) => ({ ...s, text: nameOf(m), path: m?.path ?? null, rank: m?.rank ?? null, problem: null, twice: false })));
  // svelte-ignore state_referenced_locally
  let shards = $state<{ colour: ShardColour | ""; tauforged: boolean; stat: string }[]>(Array.from({ length: kind === "warframe" ? 5 : 0 }, (_, i) => ({ colour: build.shards[i]?.colour ?? "", tauforged: build.shards[i]?.tauforged ?? false, stat: build.shards[i]?.stat ?? "" })));
  // svelte-ignore state_referenced_locally
  let helminth = $state({ ability: build.helminth?.ability ?? "", replaces: build.helminth?.replaces ?? "" });
  // svelte-ignore state_referenced_locally
  let title = $state(copy ? (build.source === "orbiter" ? `My ${item.name} build` : (build.title ?? "")) : (build.title ?? ""));
  // svelte-ignore state_referenced_locally
  let tags = $state<string[]>([...(build.tags ?? [])]);
  let tagText = $state("");
  const hasTag = (t: string) => tags.some((x) => x.toLowerCase() === t.toLowerCase());
  const flipTag = (t: string) => (tags = hasTag(t) ? tags.filter((x) => x.toLowerCase() !== t.toLowerCase()) : [...tags, t]);
  function addTyped() {
    tags = parseTags([...tags, ...parseTags(tagText)].join(","));
    tagText = "";
  }
  /** Tags the build has that aren't offered: shown too, to take off. */
  const offered = Object.values(KNOWN_TAGS).flat().map((t) => t.toLowerCase());
  // svelte-ignore state_referenced_locally
  let note = $state(build.source === "orbiter" ? "" : (build.note ?? ""));

  // What each slot's list offers: the names that fit this item, by kind of slot, each read as the
  // entry the name means (the same rule as pasting and MyOrbiter's suggestions).
  // svelte-ignore state_referenced_locally
  const names = slotNames(idx, item, kind, layout.arcanes > 0);
  const uid = `be-${Math.random().toString(36).slice(2, 8)}`;

  // Each slot takes its own kind: an aura in an aura slot, a stance in the stance slot, an exilus
  // mod in the exilus slot, regular mods in the rest (matchName says "wrong-slot" otherwise).
  // While it is being typed (`typing`) the text is left alone, and one that begins a name that fits
  // isn't wrong yet; left or entered, it is written as the game writes it, or is wrong.
  function read(s: Slot, typing: boolean, others = true) {
    const text = s.text.trim();
    s.path = null;
    s.problem = null;
    s.twice = false;
    if (text) {
      const r = checkTyped(text, names[s.role], idx, item, kind, s.role, held);
      if (r.is === "match") {
        put(s, r.match.path, text);
        if (!typing && !s.problem) s.text = r.match.name;
      } else if (r.is === "wrong") s.problem = r.problem;
      else if (!typing) s.problem = { ok: false, text, reason: "unknown", suggestions: suggest(normName(text), idx, item, kind, s.role) };
    }
    if (others) letGo();
  }
  /** Places a name, unless another slot has it: a mod or arcane goes in one slot only (capacity would count it twice; the game refuses it). */
  function put(s: Slot, path: string, text: string) {
    const other = heldElsewhere(slots, s.key, path);
    s.path = other ? null : path;
    s.problem = other ? { ok: false, text, reason: "wrong-slot", why: `already in ${other}`, suggestions: [] } : null;
    s.twice = !!other;
  }
  /** A name refused because another slot had it is placed once that slot lets go of it. */
  function letGo() {
    for (const o of slots) if (o.twice) read(o, false, false);
  }
  function choose(s: Slot, name: string, path: string) {
    s.text = name;
    put(s, path, name);
    letGo();
  }

  // The list under the slot being typed in: the names it could become, or, nothing typed, all it takes.
  let listed = $state<string | null>(null);
  let marked = $state(-1);
  const offers = $derived.by((): string[] => {
    const s = listed ? slots.find((x) => x.key === listed) : null;
    return s ? offersFor(s) : [];
  });
  const offersFor = (s: Slot) => (s.text.trim() ? checkTyped(s.text, names[s.role], idx, item, kind, s.role, held).matches : names[s.role]);
  /** The slots' names in use, to say so in the list. */
  const usedIn = $derived(new Map(slots.filter((s) => s.path && s.key !== listed).map((s) => [s.text, s.label])));
  function show(s: Slot) {
    listed = s.key;
    marked = s.text.trim() ? 0 : -1;
  }
  /** The press was on a field that had the cursor: only then does a click list all, or the list would cover the slot meant next. */
  let again = false;
  function typedIn(s: Slot) {
    read(s, true);
    show(s);
  }
  function take(s: Slot, name: string) {
    s.text = name;
    read(s, false);
    listed = null;
  }
  /** Leaving the field: what is left half typed is checked as it stands. */
  function left(s: Slot) {
    if (listed === s.key) listed = null;
    if (s.text.trim() && !s.path && !s.problem) read(s, false);
  }
  function key(e: KeyboardEvent, s: Slot) {
    const open = listed === s.key && offers.length > 0;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return show(s);
      const n = offers.length;
      marked = e.key === "ArrowDown" ? (marked + 1) % n : (Math.max(marked, 0) - 1 + n) % n;
      void tick().then(() => document.getElementById(`${uid}-o${marked}`)?.scrollIntoView({ block: "nearest" }));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (open && marked >= 0) take(s, offers[marked]);
      else read(s, false);
    } else if (e.key === "Escape" && open) {
      // The list's own Escape: the dialog doesn't take it as leaving.
      e.stopPropagation();
      listed = null;
    }
  }
  /** The list drawn is brought into view when the slot is near the bottom of what scrolls. */
  const inView = (node: HTMLElement) => node.scrollIntoView({ block: "nearest" });
  const maxOf = (s: Slot) => (s.path ? (model.catalogByUnique.get(s.path)?.maxRank ?? 0) : 0);

  const draft = $derived.by((): Build => {
    const mod = (s: Slot): BuildMod | null => (s.path ? (s.rank != null && Number.isFinite(s.rank) ? { path: s.path, rank: Math.max(0, Math.min(maxOf(s), Math.round(s.rank))) } : { path: s.path }) : null);
    const sh: BuildShard[] = shards.filter((x) => x.colour).map((x) => ({ colour: x.colour as ShardColour, tauforged: x.tauforged, ...(x.stat.trim() ? { stat: x.stat.trim() } : {}) }));
    const b: Build = {
      ...build,
      id: copy ? newBuildId() : build.id,
      source: copy ? "mine" : build.source,
      kind,
      ...editorBuild(slots.map((s) => ({ key: s.key, mod: mod(s) })), layout),
      shards: sh,
      helminth: kind === "warframe" ? helminthFrom(helminth.ability, helminth.replaces).helminth : null,
      favourite: copy ? false : build.favourite,
      importedAt: copy ? Date.now() : build.importedAt,
    };
    if (copy) {
      // A copy of a site's build is the player's, based on the site's: its page, site and author.
      const basedOn = basisFrom(build);
      if (basedOn) b.basedOn = basedOn;
      else delete b.basedOn;
      delete b.author;
      delete b.votes;
      delete b.updatedAt;
      delete b.madeFor;
    }
    const tg = parseTags([...tags, ...parseTags(tagText)].join(","));
    if (tg.length) b.tags = tg;
    else delete b.tags;
    if (title.trim()) b.title = title.trim();
    else delete b.title;
    if (note.trim()) b.note = note.trim();
    else delete b.note;
    return b;
  });
  const tier = $derived(tierOf(draft, item, model.catalogByUnique, kind));
  /** The Helminth ability typed without the one it replaces: said, and Save waits for it. */
  const helminthProblem = $derived(kind === "warframe" ? helminthFrom(helminth.ability, helminth.replaces).problem : null);
  /** What is left to fix, by the slot's name, in the order the editor shows them. */
  const wrong = $derived([...slots.filter((s) => s.problem).map((s) => ({ key: s.key, label: s.label, says: wrongName(s.problem!, item.name) })), ...(helminthProblem ? [{ key: "helminth", label: "Helminth", says: helminthProblem.replace(/^./, (c) => c.toLowerCase()) }] : [])]);
  /** The one Save went to: said in full until it is put right. */
  let sentTo = $state<string | null>(null);
  const told = $derived(wrong.find((w) => w.key === sentTo) ?? null);
  /** Names typed that the build as shown leaves out: marked in the preview, and not in the capacity. */
  const out = $derived(leftOut(slots, helminthProblem ? helminth.ability.trim() : null));
  const uncounted = $derived(Object.keys(out.slots).length + tier.unknown.length);
  const over = $derived(Math.max(0, tier.drain - tier.capacity));
  const capTip = $derived([`The mods drain ${tier.drain} of ${tier.capacity} capacity.`, ...tier.reasons.slice(Math.max(1, tier.limits.length)), uncounted ? `Names that aren't matched, and mods MyOrbiter doesn't know, aren't counted.` : ""].filter(Boolean).join("\n"));
  // svelte-ignore state_referenced_locally
  const abilities = (item.abilities ?? []).map((a) => a.name);

  let first = $state<HTMLInputElement | null>(null);
  $effect(() => {
    void tick().then(() => first?.focus());
  });
  /** A mod already in a slot (a pasted or saved build) that isn't that slot's kind: matched again, to say so. */
  function misplaced(s: Slot): boolean {
    if (!s.path || s.role === "arcane") return false;
    const c = model.catalogByUnique.get(s.path);
    return !!c && !fitsSlot(s.role, c, idx);
  }
  /** What the player can change, as one string: compared with how it was when the dialog opened. */
  const typed = () => JSON.stringify([slots.map((s) => [s.text, s.rank]), shards, helminth, title, tags, tagText, note]);
  // svelte-ignore state_referenced_locally
  const atOpen = typed();
  /** Leaving with something changed asks first (leaving.ts); the question takes the focus on Keep editing. */
  let asking = $state(false);
  let cancelButton = $state<HTMLButtonElement | null>(null);
  function leave() {
    const step = leaving(typed() !== atOpen, asking);
    if (step === "close") onclose();
    else if (step === "ask") asking = true;
    else keepEditing();
  }
  function keepEditing() {
    asking = false;
    void tick().then(() => cancelButton?.focus());
  }
  const focusIt = (node: HTMLButtonElement) => node.focus();
  // With a name left to fix nothing is saved: Save says which slot it is and puts the cursor there.
  const fields = $state<Record<string, HTMLElement | null>>({});
  function save() {
    for (const s of slots) if (s.text.trim() && (!s.path || misplaced(s))) read(s, false);
    if (wrong.length) {
      const at = wrong[0].key;
      sentTo = at;
      const field = fields[at];
      field?.focus();
      if (field && "select" in field) (field as HTMLInputElement).select();
      return;
    }
    // A site's build changed in place is the player's now, under a new id, in the old one's place.
    if (copy) onsave(draft);
    else onsave(editedInPlace(draft, typed() !== atOpen), build.id);
  }
  /** A fold opened near the bottom is brought into view once it has unfolded. */
  const unfolded = (e: Event) => (e.currentTarget as HTMLElement).scrollIntoView({ block: "nearest" });
  let tagsOpen = $state(false);
  let noteOpen = $state(false);
  const COLOUR_WORD: Record<ShardColour, string> = { crimson: "Crimson", azure: "Azure", amber: "Amber", violet: "Violet", topaz: "Topaz", emerald: "Emerald" };
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="scrim" use:scrim={leave} in:shade|global out:shade|global>
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="dialog" role="dialog" aria-modal="true" aria-label="{copy ? 'Edit a copy' : 'Edit the build'} for {item.name}" tabindex="-1" in:opens|global={{ fade: false }} out:opens|global={{ fade: false }} use:trap={{ onescape: leave }} onclick={(e) => e.stopPropagation()}>
    <div class="register head"><span>{copy ? "Edit a copy" : "Edit"} · {item.name}</span><HelpMark part="builds.editor" /></div>
    <div class="cols">
      <div class="slots">
        <label class="field t"><span class="register">Title</span><input bind:this={first} bind:value={title} placeholder="Optional" title="A name for it" /></label>
        {#each slots as s (s.key)}
          <div class="slotrow" class:bad={!!s.problem}>
            <span class="register lab">{s.label}</span>
            <input class="nm" bind:this={fields[s.key]} bind:value={s.text} role="combobox" autocomplete="off" spellcheck="false" aria-autocomplete="list" aria-expanded={listed === s.key && offers.length > 0} aria-controls="{uid}-list" aria-activedescendant={listed === s.key && marked >= 0 && offers.length ? `${uid}-o${marked}` : undefined} aria-invalid={s.problem ? "true" : undefined} aria-describedby={s.problem ? `${uid}-p-${s.key}` : undefined} placeholder={s.role === "arcane" ? "Arcane" : s.role === "aura" ? "Aura mod" : s.role === "stance" ? "Stance" : s.role === "exilus" ? "Exilus mod" : "Mod"} aria-label="{s.label}: {s.role === 'arcane' ? 'arcane' : 'mod'} name" title="Type a name: the ones that fit {item.name} are listed as you type (↓, or a second click, lists them all)" oninput={() => typedIn(s)} onchange={() => read(s, false)} onblur={() => left(s)} onpointerdown={() => (again = document.activeElement === fields[s.key])} onclick={() => { if (again && !s.text.trim()) show(s); }} onkeydown={(e) => key(e, s)} />
            <input class="rk" type="number" min="0" max={maxOf(s) || 10} bind:value={s.rank} placeholder="max" aria-label="{s.label}: rank" title="Rank wanted: empty for max{maxOf(s) ? ` (${maxOf(s)})` : ''}" />
            {#if s.problem}
              <span class="prob small" id="{uid}-p-{s.key}">
                {s.problem.reason === "wrong-gear" ? `${s.problem.why ?? "For other gear"}, not ${item.name}.` : s.problem.reason === "wrong-slot" ? `${(s.problem.why ?? "Not for this slot").replace(/^./, (c) => c.toUpperCase())}.` : s.problem.reason === "no-flawed" ? "No Flawed version." : "Not found."}
                {#each s.problem.suggestions as g (g.path)}<button type="button" class="sug" title="Use {g.name}" onclick={() => choose(s, g.name, g.path)}>{g.name}</button>{/each}
              </span>
            {/if}
            {#if listed === s.key && offers.length}
              <!-- A press in the list, its scrollbar included, leaves the cursor in the field. -->
              <ul class="offers" id="{uid}-list" role="listbox" aria-label="Names that fit {s.label}" use:inView onmousedown={(e) => e.preventDefault()}>
                {#each offers as n, i (n)}
                  <!-- svelte-ignore a11y_click_events_have_key_events -->
                  <li id="{uid}-o{i}" role="option" aria-selected={i === marked} class:at={i === marked} onclick={() => take(s, n)} onmousemove={() => (marked = i)}><span class="on">{n}</span>{#if usedIn.has(n)}<span class="used">In {usedIn.get(n)}</span>{/if}</li>
                {/each}
              </ul>
            {/if}
          </div>
        {/each}
        {#if shards.length}
          <span class="register sub">Archon shards</span>
          {#each shards as x, i (i)}
            <div class="shardrow">
              <select bind:value={x.colour} aria-label="Shard {i + 1}: colour" title="The shard's colour (none: empty)"><option value="">None</option>{#each SHARD_COLOURS as c (c)}<option value={c}>{COLOUR_WORD[c]}</option>{/each}</select>
              <label class="tau" title="Tauforged: a stronger shard of the same colour"><input type="checkbox" bind:checked={x.tauforged} disabled={!x.colour} /> Tauforged</label>
              <input bind:value={x.stat} placeholder="Stat (optional)" disabled={!x.colour} aria-label="Shard {i + 1}: stat" title="What it's set to: Ability Strength, Health…" />
            </div>
          {/each}
          <span class="register sub">Helminth</span>
          <div class="shardrow">
            <input bind:value={helminth.ability} placeholder="Ability (optional)" aria-label="Helminth ability" title="The ability you subsume onto {item.name}" />
            {#if abilities.length}<select bind:this={fields.helminth} bind:value={helminth.replaces} aria-label="Ability it replaces" title="Which of {item.name}'s abilities it replaces"><option value="">Replaces…</option>{#each abilities as a (a)}<option value={a}>{a}</option>{/each}</select>
            {:else}<input bind:this={fields.helminth} bind:value={helminth.replaces} placeholder="Replaces (ability)" aria-label="Ability it replaces" title="Which of {item.name}'s abilities it replaces: MyOrbiter doesn't know them by name, so type it" />{/if}
          </div>
          {#if helminthProblem}<span class="prob small">{helminthProblem}.</span>{/if}
        {/if}
        <button type="button" class="foldb" aria-expanded={tagsOpen} title={tagsOpen ? "Fold the tags" : "What it's for: pick tags, or type your own"} onclick={() => (tagsOpen = !tagsOpen)}><span class="register">Tags</span><span class="has">{draft.tags?.join(", ") ?? "None"}</span><span class="chev" aria-hidden="true">▾</span></button>
        {#if tagsOpen}<div transition:reveal onintroend={unfolded}><div class="tagpick" role="group" aria-label="Tags">
          {#each TAG_FAMILIES as f (f)}
            <span class="tf"><span class="register">{f}</span>{#each KNOWN_TAGS[f] as t (t)}<button type="button" class="tagchip" class:on={hasTag(t)} aria-pressed={hasTag(t)} title={hasTag(t) ? `Tagged ${t}: click to take it off` : `Tag it ${t}`} onclick={() => flipTag(t)}>{t}</button>{/each}</span>
          {/each}
          {#if tags.some((t) => !offered.includes(t.toLowerCase()))}<span class="tf"><span class="register">Yours</span>{#each tags.filter((t) => !offered.includes(t.toLowerCase())) as t (t)}<button type="button" class="tagchip on" aria-pressed="true" title="Tagged {t}: click to take it off" onclick={() => flipTag(t)}>{t}</button>{/each}</span>{/if}
          <input class="tagin" bind:value={tagText} placeholder="Other tags, by commas" aria-label="Other tags" title="Any other tag: type it and press Enter (commas between several)" onkeydown={(e) => e.key === "Enter" && (e.preventDefault(), addTyped())} onblur={addTyped} />
        </div></div>{/if}
        <button type="button" class="foldb" aria-expanded={noteOpen} title={noteOpen ? "Fold the note" : "Anything to remember about it"} onclick={() => (noteOpen = !noteOpen)}><span class="register">Note</span><span class="has">{note.trim() || "None"}</span><span class="chev" aria-hidden="true">▾</span></button>
        {#if noteOpen}<div transition:reveal onintroend={unfolded}><div><textarea bind:value={note} rows="2" placeholder="Optional" aria-label="Note" title="Anything to remember about it"></textarea></div></div>{/if}
      </div>
      <div class="pv"><ModGrid {model} build={draft} {tier} left={out} /><p class="dim small">{tier.reasons[0]}</p></div>
    </div>
    <div class="row end">
      <span class="fit" title={capTip}>
        <span class="register">Capacity</span> <b class:bad={over > 0}>{tier.drain}/{tier.capacity}</b>
        {#if over}<span class="bad">{over} over</span>{/if}
        {#each takesWords(kind, tier) as w (w)}<span class="takes">{w}</span>{/each}
        {#if uncounted}<span class="miss">{uncounted} name{uncounted === 1 ? "" : "s"} not counted</span>{/if}
      </span>
      {#if asking}
        <span class="warn small">Discard what you changed?</span>
        <button type="button" class="danger" title="Close it and lose what you changed" onclick={onclose}>Discard</button>
        <button type="button" title="Go back to the build: nothing is lost" onclick={keepEditing} use:focusIt>Keep editing</button>
      {:else}
      <span class="warn small" role="status">{#if told}{told.label}: {told.says}{:else if wrong.length}{toFix(wrong.map((w) => w.label))} to fix{/if}</span>
      <button type="button" onclick={leave} bind:this={cancelButton} title="Close without saving">Cancel</button>
      <button type="button" class="stamp gold" title={wrong.length ? `Goes to ${wrong[0].label}, which is left to fix: fix or clear it first` : copy ? "Save it as your own build" : "Save the changes"} onclick={save}>{copy ? "Save as mine" : "Save"}</button>
      {/if}
    </div>
  </div>
</div>

<style>
  .scrim { position: fixed; inset: 0; z-index: 50; background: rgb(6 7 9 / 72%); display: grid; place-items: center; padding: 1rem; }
  .dialog { clip-path: var(--cut); width: min(64rem, 100%); max-height: calc(100vh - 2rem); overflow: hidden; background: var(--plate); border: 1px solid var(--rule-bright); padding: 1.2rem 0 0; display: grid; grid-template-rows: auto minmax(0, 1fr) auto; gap: .8rem; box-shadow: 0 1.5rem 4rem rgb(0 0 0 / 50%); }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 0 1.4rem; color: var(--sec); }
  .cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); gap: 1.2rem; align-items: start; overflow: auto; padding: 2px 1.4rem .6rem; }
  .pv { position: sticky; top: 0; display: grid; gap: .5rem; }
  .slots { display: grid; gap: .35rem; }
  .field { display: grid; gap: .25rem; }
  .field.t { margin-bottom: .3rem; }
  .slotrow { position: relative; display: grid; grid-template-columns: 4.6rem minmax(0, 1fr) 4.2rem; gap: .2rem .5rem; align-items: center; }
  .lab { font-size: 11px; }
  .slotrow input { text-transform: none; letter-spacing: 0; font-family: var(--face-text); font-size: .84rem; padding: .3rem .5rem; }
  .slotrow .rk { text-align: right; width: 100%; min-width: 0; }
  .slotrow.bad .nm { border-color: var(--oxblood); }
  .prob { grid-column: 2 / -1; display: flex; flex-wrap: wrap; align-items: center; gap: .3rem; color: var(--oxblood); }
  /* The names a half-typed one could become, over the slots under it. */
  .offers { position: absolute; z-index: 5; top: calc(100% + 2px); left: 5.1rem; right: 0; max-height: 13rem; overflow: auto; margin: 0; padding: .2rem 0; list-style: none; background: var(--plate); border: 1px solid var(--rule-bright); box-shadow: 0 .8rem 2rem rgb(0 0 0 / 55%); }
  .offers li { display: flex; align-items: center; justify-content: space-between; gap: .6rem; padding: .28rem .6rem; font-size: .84rem; color: var(--platinum); cursor: pointer; }
  .offers li.at { background: var(--raised); box-shadow: inset 2px 0 0 var(--sec); }
  .used { font-size: .74rem; color: var(--platinum-deep); white-space: nowrap; }
  .sug { padding: .12rem .4rem; font-size: 11px; }
  .sub { margin-top: .5rem; }
  .shardrow { display: flex; gap: .5rem; align-items: center; }
  .shardrow input:not([type="checkbox"]) { flex: 1; min-width: 0; text-transform: none; letter-spacing: 0; font-family: var(--face-text); font-size: .84rem; }
  .tau { display: inline-flex; align-items: center; gap: .3rem; font-size: .78rem; color: var(--platinum-dim); white-space: nowrap; }
  /* Tags and Note, folded to a line that says what they hold. */
  .foldb { display: flex; align-items: center; gap: .6rem; width: 100%; margin-top: .3rem; padding: .35rem .5rem; text-align: left; }
  .foldb .has { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--face-text); font-size: .8rem; letter-spacing: 0; text-transform: none; color: var(--platinum-dim); }
  .foldb .chev { font-size: .7rem; color: var(--platinum-deep); }
  .tagpick { display: grid; gap: .3rem; }
  .tf { display: flex; flex-wrap: wrap; align-items: center; gap: .25rem; }
  .tf .register { font-size: 11px; width: 6.5rem; }
  .tagchip { padding: .12rem .45rem; font-family: var(--face-text); font-size: .74rem; letter-spacing: 0; text-transform: none; color: var(--platinum-dim); }
  .tagchip.on { color: var(--slab); background: var(--sec); border-color: var(--sec); }
  .tagin { text-transform: none; letter-spacing: 0; font-family: var(--face-text); font-size: .82rem; padding: .3rem .5rem; }
  textarea { width: 100%; font: inherit; font-size: .84rem; color: var(--platinum); background: var(--well); border: 1px solid var(--rule-control); padding: .4rem .5rem; resize: vertical; }
  input:focus-visible, select:focus-visible, textarea:focus-visible { outline: 2px solid var(--sec); outline-offset: 1px; }
  .row { display: flex; gap: .6rem; align-items: center; }
  /* Stays at the bottom while the slots scroll over it. */
  .end { justify-content: flex-end; padding: .7rem 1.4rem .9rem; border-top: 1px solid var(--rule); background: var(--plate); }
  .end button { flex: none; }
  .fit { display: flex; flex-wrap: wrap; align-items: baseline; gap: .1rem .6rem; font-size: .84rem; color: var(--platinum-dim); }
  .fit .register { font-size: 11px; }
  .fit b { color: var(--platinum); font-variant-numeric: tabular-nums; }
  .fit .bad, .fit b.bad { color: var(--oxblood); }
  .miss { color: var(--alert); }
  .warn { flex: 1; min-width: 0; color: var(--alert); text-align: right; }
  :global(html[data-room~="lt1100"]) .cols { grid-template-columns: 1fr; }
  :global(html[data-room~="lt1100"]) .pv { position: static; }
</style>
