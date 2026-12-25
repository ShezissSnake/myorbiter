<script lang="ts">
  import { DAILY_PRICE } from "../core/dailyPrice";
  import { whileShown, whileShownEvery } from "../pane.svelte";
  import Count from "../ui/Count.svelte";
  // Every warframe, weapon, companion and archwing as a card: its artwork, each part as a chip
  // (gold when you have it), and whether you own it, have mastered it, or can build it now.
  // A click opens everything about it.
  import Avail from "../ui/Avail.svelte";
  import type { Model } from "../core/model";
  import type { Settings } from "../backend";
  import { collection, covered, GROUPS, type CollectionItem, type Group } from "../core/collection";
  import { details } from "../details.svelte";
  import { foundryBuilds, foundryTag } from "../core/foundry";
  import { readyTag, type TagForm } from "../core/buildPlan";
  import { describe } from "../core/describe";
  import { until } from "../core/traders";
  import Thumb from "../ui/Thumb.svelte";
  import PageHead from "../ui/PageHead.svelte";
  import { nextStep } from "../nextStep.svelte";
  import EmptyNote from "../ui/EmptyNote.svelte";
  import HelpMark from "../ui/HelpMark.svelte";
  import Stat from "../ui/Stat.svelte";
  import Seg from "../ui/Seg.svelte";
  import Browse from "../ui/Browse.svelte";
  import Named from "../ui/Named.svelte";
  import type { Column } from "../ui/table";
  import ItemCard from "../ui/ItemCard.svelte";
  import PartChip from "../ui/PartChip.svelte";
  import GameIcon, { kindIcon } from "../ui/GameIcon.svelte";
  import P from "../ui/P.svelte";
  import CodexRings from "../ui/CodexRings.svelte";
  import { codexRings, someNames } from "../core/codex";
  import { takeIntent } from "../intent.svelte";
  import Kind from "../ui/Kind.svelte";

  let { model, settings = $bindable() }: { model: Model; settings: Settings } = $props();
  /** Why no part counts as held, and the one step: no figures or parts missing from an empty collection (core/emptyWhy.ts); null once an inventory was read. */
  const why = $derived(nextStep.why("foundry", model));

  const all = $derived(collection(model));

  // The category is picked on the Codex rings above (a click on the lit one, or All, shows every one).
  let group = $state<Group | "all">("warframes");
  let show = $state<"all" | "todo" | "owned" | "build" | "fav">("all");
  // A link may ask for a category and what to show ("foundry?group=primary&show=todo", from Wishlist's rings).
  $effect(() => {
    const want = takeIntent("foundry");
    if (!want) return;
    if (want.group === "all" || GROUPS.some((g) => g.v === want.group)) group = want.group as Group | "all";
    if (want.show && ["all", "todo", "owned", "build"].includes(want.show)) show = want.show as typeof show;
    if (want.q != null) q = want.q;
  });
  let sort = $state({ key: "name", desc: false });
  let q = $state("");

  const favs = $derived(new Set(settings.favourites));
  // A kitgun chamber shows under Primary and Secondary both (counted once in every total).
  const inGroup = $derived(group === "all" ? all : all.filter((c) => c.groups.includes(group as Group)));
  const shown = $derived.by(() => {
    const needle = q.trim().toLowerCase();
    // A search, and your wishlist (its count is every category's), look through every category.
    return (needle || show === "fav" ? all : inGroup).filter((c) => {
      // By name or kind ("kitgun" finds every chamber).
      if (needle && !c.name.toLowerCase().includes(needle) && !c.type.toLowerCase().includes(needle)) return false;
      if (show === "todo") return !c.mastered && !c.unobtainable;
      if (show === "owned") return c.owned;
      if (show === "build") return c.buildable || c.building;
      if (show === "fav") return favs.has(c.unique);
      return true;
    });
  });
  const filtered = $derived(!!q.trim() || show !== "all");
  function clear() {
    q = "";
    show = "all";
  }
  /** The share of its parts you hold or have in the Foundry. */
  const have = (c: CollectionItem) => {
    const pieces = c.parts.filter((p) => !p.resource);
    return pieces.length ? pieces.filter(covered).length / pieces.length : 0;
  };
  const pieces = (c: CollectionItem) => c.parts.filter((p) => !p.resource).length;
  const columns: Column<CollectionItem>[] = [
    { key: "name", label: "Name", value: (c) => c.name, cell: nameCell, defaultDesc: false, width: "22rem" },
    { key: "type", label: "Type", value: (c) => c.type, muted: true, defaultDesc: false, minor: true, cell: kindCell },
    // Not mastered first, then what you own, then the most parts in hand.
    { key: "close", label: "Closest to done", value: (c) => (pieces(c) ? `${pieces(c) - missing(c)}/${pieces(c)} parts` : null), sortValue: (c) => (c.mastered ? -1 : (c.owned ? 2 : 0) + have(c)), align: "right", muted: true, title: "Parts in hand or in the Foundry. Sorted: not mastered first, then what you own, then the most parts in hand" },
    { key: "points", label: "Mastery", value: (c) => c.points, sortValue: (c) => (c.mastered ? -1 : c.points), align: "right", cell: pointsCell, title: "The mastery points it gives. Sorted: not mastered first" },
    { key: "price", label: "Set price", value: (c) => (c.setPrice == null ? null : Math.round(c.setPrice)), align: "right", cell: priceCell, title: `Its set's price. ${DAILY_PRICE}` },
    { key: "mr", label: "MR", value: (c) => c.masteryReq || null, align: "right", muted: true, minor: true, title: "The Mastery Rank it needs" },
    { key: "state", label: "", value: () => null, cell: stateCell, sortable: false },
  ];
  // The band counts every category (the rings above give each one's mastered); the line under the
  // rings names what to build and level in the one picked.
  const mastered = $derived(all.filter((c) => c.mastered).length);
  const ownedOnly = $derived(all.filter((c) => c.owned && !c.mastered).length);
  /** Of those, builds to gild before levelling gives their mastery. */
  const toGild = $derived(all.filter((c) => c.step === "gild").length);
  // Only what would still give mastery: a part set for something mastered is just spares.
  // Can build now means everything in hand, resources too: parts with resources still to farm, or
  // with the recipes not read yet (so no resource counted), are named apart.
  const canBuild = (c: CollectionItem) => c.buildable && !c.mastered;
  const buildable = $derived(all.filter((c) => canBuild(c) && readyTag(c).tier === "now").length);
  // One with a part still in the Foundry is neither: that part is claimed first.
  const partsReady = $derived(all.filter((c) => canBuild(c) && !["now", "wait"].includes(readyTag(c).tier)).length);
  const groupLabel = $derived(GROUPS.find((g) => g.v === group)?.label ?? "");

  function toggleFav(u: string) {
    settings.favourites = favs.has(u) ? settings.favourites.filter((x) => x !== u) : [u, ...settings.favourites];
  }
  // What's in your foundry now (as Home shows it), so this page and Home tell the same story.
  let now = $state(Date.now());
  $effect(() => whileShownEvery("foundry", 60_000, () => (now = Date.now()), () => now));
  const builds = $derived.by(whileShown("foundry", () => foundryBuilds(model, settings.game.foundryReady, now)));
  const readyToClaim = $derived(builds.filter((b) => b.ready).length);
  /**
   * What a build in your foundry opens: the gear itself, or for a part (Gauss Chassis) the gear it
   * goes into, whose details list it. Null for what has no details (Forma, a Lazulite Toroid).
   */
  const opensOf = (name: string): { u: string; parent: string | null } | null => {
    const d = describe(model, name);
    if (d?.kind === "gear") return { u: d.item.uniqueName, parent: null };
    if (d?.kind === "part") return { u: d.parentUnique, parent: d.parent };
    if (d?.kind === "set") return { u: d.parentUnique, parent: null };
    const words = name.split(" ");
    for (let n = words.length - 1; n > 0; n--) {
      const g = describe(model, words.slice(0, n).join(" "));
      if (g?.kind === "gear") return { u: g.item.uniqueName, parent: g.item.name };
    }
    return null;
  };
  const rings = $derived(codexRings(model));
  // What to do next in the category picked, by name: build, then level (the most mastery first).
  const nextLine = $derived.by(() => {
    const byPoints = (xs: CollectionItem[]) => [...xs].sort((a, b) => b.points - a.points || a.name.localeCompare(b.name)).map((c) => c.name);
    const build = byPoints(inGroup.filter((c) => canBuild(c) && !c.waiting.length));
    const level = byPoints(inGroup.filter((c) => c.owned && !c.mastered && c.step !== "gild"));
    // Modular gear: a part in hand to put together, a build to gild.
    const assemble = byPoints(inGroup.filter((c) => c.step === "assemble"));
    const gild = byPoints(inGroup.filter((c) => c.step === "gild"));
    const revive = byPoints(inGroup.filter((c) => c.step === "revive"));
    const said =
      [build.length ? `build ${someNames(build)}` : "", assemble.length ? `assemble ${someNames(assemble)}` : "", revive.length ? `revive ${someNames(revive)}` : "", gild.length ? `gild ${someNames(gild)}` : "", level.length ? `level ${someNames(level)}` : ""].filter(Boolean).join(" · ") ||
      (inGroup.length && inGroup.every((c) => c.mastered) ? "every one mastered" : "nothing to build or level now. The cards show what each still needs");
    return group === "all" ? said[0].toUpperCase() + said.slice(1) : `${groupLabel}: ${said}`;
  });
  const missing = (c: CollectionItem) => c.parts.filter((p) => !p.resource && !covered(p)).length;
</script>

{#snippet kindCell(c: CollectionItem)}<Kind kind={c.type} />{/snippet}
{#snippet nameCell(c: CollectionItem)}<Named file={c.image} name={c.name}>{#if favs.has(c.unique)}<span class="star" title="On your wishlist">★</span>{/if}</Named>{/snippet}
{#snippet pointsCell(c: CollectionItem)}<span class="pts" class:dim={c.mastered}><GameIcon name="mastery" size={12} />{c.points.toLocaleString("en")}</span>{/snippet}
{#snippet priceCell(c: CollectionItem)}{#if c.setPrice != null}<P v={Math.round(c.setPrice)} />{/if}{/snippet}
{#snippet stateCell(c: CollectionItem, form: TagForm = "row")}
  {#if c.mastered}<span class="tag good">✓ Mastered</span>
  {:else if c.step === "level"}<span class="tag mastery" title={c.stepHow}>{c.stepTag}</span>
  {:else if c.step && c.step !== "claim"}<span class="tag ok" title={c.stepHow}>{c.stepTag}</span>
  {:else if c.owned}<span class="tag mastery">Owned · level it</span>
  {:else if foundryTag(model, c, now)}{@const f = foundryTag(model, c, now)!}<span class="tag {f.tone}" title={f.title}>{f.label}</span>
  {:else if c.buildable}
    {@const t = readyTag(c, form, undefined, now)}
    <span class="tag {t.tone}" title={t.title}>{t.label}</span>
  {:else if !why && c.parts.some((p) => !p.resource)}<span class="tag" title="Parts or blueprints you don't hold yet: open it for where each comes from">{missing(c)} part{missing(c) === 1 ? "" : "s"} missing</span>{/if}
  {#if c.resurgence}<Avail v="resurgence" />{:else if c.vaulted}<Avail v="vaulted" />{/if}
{/snippet}
{#snippet card(c: CollectionItem, open: () => void)}
  <ItemCard
    hover={c.name}
    title={c.name}
    sub={`${c.type}${c.masteryReq ? ` · MR ${c.masteryReq}` : ""}`}
    image={c.image}
    fallback={kindIcon(c.type, c.name)}
    markPrime
    done={c.mastered}
    fav={favs.has(c.unique)}
    onfav={() => toggleFav(c.unique)}
    onopen={open}
    spot={c.groups.length > 1 ? "chamber" : undefined}
  >
    <!-- Parts then resources in one row, wrapping together, so a resource sits beside the last part rather than under all of them. -->
    {#if c.partBuilt || c.step === "revive"}
      <!-- A chamber or model already built: its blueprint is spent. What's next instead, and who does it. -->
      {#if c.stepBrief && !c.mastered}<p class="next" title={c.stepHow}>{c.stepBrief}</p>{/if}
    {:else}
    <div class="chips">
      {#each c.parts.filter((p) => !p.resource) as p, i (i)}<PartChip part={p} size={38} />{/each}
      <!-- Resources only when you're short of one: the 839 Orokin Cells you hold say nothing on a mastered frame. -->
      {#each c.parts.filter((p) => p.resource && !c.mastered && p.have < p.required) as p, i (i)}<span class="res"><PartChip part={p} size={28} /></span>{/each}
    </div>
    {/if}
    {#snippet foot()}
      {@render stateCell(c, "card")}
      <span class="grow"></span>
      {#if c.setPrice != null}<P v={Math.round(c.setPrice)} />{:else if !c.mastered}<span class="pts" title="The mastery points it gives"><GameIcon name="mastery" size={12} />{c.points.toLocaleString("en")}</span>{/if}
    {/snippet}
  </ItemCard>
{/snippet}

<!-- With no inventory read, no figures and no rings: they would count an empty collection as yours. -->
{#snippet band()}
  <Stat label="Mastered" note={`Of all ${all.length.toLocaleString("en")}, every category`}><GameIcon name="mastery" size={30} /><Count value={mastered} /><span class="of">/{all.length}</span></Stat>
  <Stat label="Owned, not mastered" tone="gold" note={toGild ? `Every category · ${toGild} to gild first${toGild < ownedOnly ? ", level the rest" : ""}` : "Every category · level these"}><Count value={ownedOnly} /></Stat>
  <Stat label="Can build now" note={partsReady ? `Every category · ${partsReady} more with every part, resources short or not checked` : "Every category · every part and resource in hand"}><Count value={buildable} /></Stat>
  <Stat label="Ready to claim" spot={builds.length ? null : "queue"} tone={readyToClaim ? "gold" : "dim"} note={builds.length ? `Of ${builds.length} in your foundry` : "Nothing building"}><Count value={readyToClaim} /></Stat>
{/snippet}
{#snippet hero()}<CodexRings {rings} lit={group === "all" ? null : group} onpick={(g) => (group = group === g ? "all" : g)} all={{ onpick: () => (group = "all"), action: "Click to show every category" }} action={(r) => (group === r.group ? "Click to show every category" : `Click to show only ${r.label.toLowerCase()}`)} line={nextLine} />{/snippet}
<div class="page"><div class="page-inner">
  <PageHead title="Foundry" help={{ band: "foundry.band", hero: "foundry.codex" }} brief="Everything you can master, part by part." blurb="Everything you can master, with the parts you hold (gold: in hand). Click one for its stats, drops and prices." band={why ? undefined : band} hero={why ? undefined : hero} />
  {#if why}<EmptyNote {why} />{/if}

  {#if builds.length}
    <!-- The foundry itself: what's building and what's ready to claim, soonest first. -->
    <div class="qbox">
    <ul class="queue" aria-label="In your foundry" data-card="queue">
      {#each builds as b (b.key)}
        {@const o = opensOf(b.name)}
        <li class:ready={b.ready}>
          {#snippet inner()}
            <Thumb file={b.image} size={24} name={b.name} />
            <span class="qn">{b.name}</span>
            <span class="qw">{b.ready ? "Claim it" : until(new Date(b.readyAt).toISOString(), now)}</span>
          {/snippet}
          <!-- A part opens the gear it's for; what has no details is a plain tag, not a dead button. -->
          {#if o}<button type="button" class="qb" title={o.parent ? `${b.name}: part of ${o.parent}. Click for ${o.parent}'s details` : `${b.name}: details`} onclick={() => details.open(o.u)}>{@render inner()}</button>
          {:else}<span class="qb tag-like" title={b.name}>{@render inner()}</span>{/if}
        </li>
      {/each}
    </ul>
    <HelpMark part="foundry.queue" corner />
    </div>
  {/if}

  {#snippet filters()}
    <input type="search" placeholder="Filter items…" bind:value={q} aria-label="Filter items by name or kind" title="Looks through every category, by name or kind (Kitgun, MOA, Zaw)" />
    <Seg label="Show" bind:value={show} options={[{ v: "all", label: "All", title: "Everything in this group" }, { v: "todo", label: "Not mastered", title: "What you still have to master" }, { v: "owned", label: "Owned", title: "What you have built (mastered or not)" }, { v: "build", label: "Can build", title: "Every part in hand or in the Foundry, or in the Foundry itself" }, ...(favs.size || show === "fav" ? [{ v: "fav" as const, label: `★ Wishlist ${favs.size}`, title: "What you starred, from every category (star a card to add it)" }] : [])]} />
    <HelpMark part="foundry.filters" />
  {/snippet}

  <Browse {filters} id="foundry" heading="Foundry" rows={shown} {columns} key={(c) => c.unique} bind:sort {card} title={(c) => c.name} onopen={(c) => details.open(c.unique)} min="19rem" clear={filtered ? clear : null} empty="Nothing here." />
</div></div>

<style>
  .qbox { position: relative; margin: 0 0 var(--step); padding-right: 34px; }
  .queue { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: .5rem; }
  .qb { all: unset; box-sizing: border-box; display: inline-flex; align-items: center; gap: .5rem; padding: .3rem .7rem .3rem .35rem; border: 1px solid var(--rule); background: var(--plate); cursor: pointer; font-size: .84rem; }
  .qb.tag-like { cursor: default; }
  /* Pressed (all: unset drops the buttons' own): it sinks a pixel. */
  button.qb { transition: transform var(--snap) var(--out); }
  button.qb:active { transform: translateY(1px); background: var(--well); }
  button.qb:hover { border-color: var(--gold-dim); }
  .qb:focus-visible { outline: 2px solid var(--gold); outline-offset: 2px; }
  .qn { color: var(--platinum); }
  .qw { color: var(--platinum-deep); font-size: .76rem; }
  .ready .qb { border-color: color-mix(in srgb, var(--verdigris) 55%, transparent); }
  .ready .qw { color: var(--verdigris); font-weight: 600; }
  .chips { display: flex; flex-wrap: wrap; gap: .45rem; }
  .chips { align-items: center; row-gap: .7rem; }
  .chips .res { display: inline-flex; margin-left: .15rem; padding-bottom: 4px; }
  .pts { display: inline-flex; align-items: center; gap: .25rem; color: var(--platinum-dim); font-variant-numeric: tabular-nums; }
  .next { margin: 0; font-size: .8rem; line-height: 1.4; color: var(--platinum-dim); display: -webkit-box; -webkit-line-clamp: 4; line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
  .star { margin-left: .4rem; color: var(--gold); }
</style>
