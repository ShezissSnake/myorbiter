<script lang="ts">
  import { links, openUrl } from "../links.svelte";
  import Opening from "../ui/Opening.svelte";
  import Count from "../ui/Count.svelte";
  import Fold from "../ui/Fold.svelte";
  import Tabs from "../ui/Tabs.svelte";
  import { info } from "../hover.svelte";
  import type { Model } from "../core/model";
  import { effortOrder, masteryRows, type MasteryRow } from "../core/views";
  import { missingChip, missingChipTip, switchCounts, viewRows } from "./masteryList";
  import { METHOD_LABEL, rankLabel, rankThreshold } from "../core/acquire";
  import { pointsText, pointsTitle } from "../core/masteryText";
  import { readyTag } from "../core/buildPlan";
  import Effort from "../ui/Effort.svelte";
  import GameIcon, { kindIcon } from "../ui/GameIcon.svelte";
  import Browse from "../ui/Browse.svelte";
  import ItemCard from "../ui/ItemCard.svelte";
  import PartChip from "../ui/PartChip.svelte";
  import { collectionItem, GROUPS } from "../core/collection";
  import { familyOf } from "../core/modular";
  import { takeIntent } from "../intent.svelte";
  import { details } from "../details.svelte";
  import { finishOdds } from "../core/wishlist";
  import P from "../ui/P.svelte";
  import Named from "../ui/Named.svelte";
  import Thumb from "../ui/Thumb.svelte";
  import Avail from "../ui/Avail.svelte";
  import Chip from "../ui/Chip.svelte";
  import Seg from "../ui/Seg.svelte";
  import Stat from "../ui/Stat.svelte";
  import PageHead from "../ui/PageHead.svelte";
  import { nextStep } from "../nextStep.svelte";
  import EmptyNote from "../ui/EmptyNote.svelte";
  import HelpMark from "../ui/HelpMark.svelte";
  import { matches, type Column } from "../ui/table";
  import { marketUrl, wikiUrl } from "../backend";
  import { itemReadyTimes, levelStage, rankingUp } from "../core/foundry";
  import { until } from "../core/traders";
  import PlatMastery from "../ui/PlatMastery.svelte";
  import AdversaryView from "../ui/AdversaryView.svelte";
  import CodexRings from "../ui/CodexRings.svelte";
  import { codexRings, ringTotal, rowGroups, someNames } from "../core/codex";
  import type { Group } from "../core/collection";
  import { keepWhile, whenIdle, whileShown, whileShownEvery } from "../pane.svelte";
  import { arrive, fresh } from "../motion";
  import { inBackground } from "../progress.svelte";
  import Kind from "../ui/Kind.svelte";
  import Vessel from "../ui/Vessel.svelte";

  let { model, masteryRank = null, wishlist = $bindable([]), foundryReady = [] }: { model: Model; masteryRank?: number | null; wishlist?: string[]; foundryReady?: [string, number][] } = $props();
  /** Why nothing counts as mastered or owned, and the one step (core/emptyWhy.ts): no 0 of 794 and no "easiest next" from an empty collection. Null once an inventory was read. */
  const why = $derived(nextStep.why("mastery", model));
  // Things you only have to level: in your arsenal, built and waiting in the Foundry, or building.
  let now = $state(Date.now());
  $effect(() => whileShownEvery("mastery", 60_000, () => (now = Date.now()), () => now));
  const readyAt = $derived.by(whileShown("mastery", () => itemReadyTimes(model, foundryReady)));
  const stageOf = (r: MasteryRow) => levelStage(model, r.unique, readyAt, now);
  const stageTag = (r: MasteryRow) => {
    const s = stageOf(r);
    // A modular part still building says when it's ready; ready, its step: claim it, then assemble it.
    if (r.stepTag && !(r.step === "claim" && s.stage === "building")) return r.stepTag;
    return s.stage === "claim" ? "Built · claim it in the Foundry" : s.stage === "building" ? `Building${s.readyAt ? ` · ready in ${until(new Date(s.readyAt).toISOString(), now)}` : ""}` : "Owned · level it";
  };
  const rankTo = (r: MasteryRow) => (r.points === 4000 || r.points === 8000 ? 40 : 30);
  const stageText = (r: MasteryRow) => {
    // Modular gear says what levelling means for it (gilded, or gild first), naming who to see;
    // the card's tooltip has where and what it takes.
    if (r.step) return r.stepBrief ?? r.acq.how;
    const s = stageOf(r);
    return s.stage === "claim" ? `Built and waiting in your Foundry: claim it, then rank it to ${rankTo(r)} for the mastery.` : s.stage === "building" ? `Building in your Foundry${s.readyAt ? `, ready in ${until(new Date(s.readyAt).toISOString(), now)}` : ""}: then rank it to ${rankTo(r)}.` : `In your arsenal: rank it to ${rankTo(r)} for the mastery.`;
  };
  const wished = $derived.by(whileShown("mastery", () => new Set(wishlist)));
  const toggleWish = (u: string) => (wishlist = wished.has(u) ? wishlist.filter((x) => x !== u) : [u, ...wishlist]);
  /** Chance of every missing part from the relics you hold (primes whose parts all come from relics). */
  const odds = (r: MasteryRow) => (r.isPrime && r.missingParts.length && r.missingParts.every((p) => p.sources.length) ? finishOdds(model, r.missingParts) : null);
  const pct = (x: number) => (x >= 0.995 ? "99%+" : x > 0 && x < 0.005 ? "<1%" : `${Math.round(x * 100)}%`);

  let query = $state("");
  let category = $state("all");
  let kind = $state<"all" | "prime" | "normal">("all");
  let effort = $state<"all" | "2" | "3" | "4">("all");
  let showUnavailable = $state(false);
  /** Vaulted primes that can only be traded for (acq.tradeOnly): held back until ticked. */
  let showVaulted = $state(false);
  /** A Codex ring picked above: one category, its kinds together (Archwing with arch-guns and arch-melee). */
  let ring = $state<Group | null>(null);
  let sort = $state({ key: "effort", desc: false });
  /** Easiest first, what platinum buys, cheapest first, or the adversary weapons. */
  let view = $state<"effort" | "plat" | "adversary">("effort");
  // A link may ask for a ring or a search ("mastery?group=amps", What's New's Show me).
  $effect(() => {
    const want = takeIntent("mastery");
    if (!want) return;
    if (want.group && GROUPS.some((g) => g.v === want.group)) ring = want.group as Group;
    if (want.q != null) query = want.q;
  });

  // Show unavailable and Vaulted only add, so on their own they hide nothing.
  const filtered = $derived(!!query.trim() || category !== "all" || ring != null || kind !== "all" || effort !== "all");
  function clear() {
    query = "";
    category = "all";
    ring = null;
    kind = "all";
    effort = "all";
    showUnavailable = false;
    showVaulted = false;
  }

  const all = $derived.by(whileShown("mastery", () => masteryRows(model)));
  const categories = $derived([...new Set(all.map((r) => r.category))].sort());
  /** The filters as they stand, before what the two switches add. */
  const fits = (r: MasteryRow) =>
    (category === "all" || r.category === category) &&
    (ring == null || rowGroups(model, r.unique, r.category).includes(ring)) &&
    (kind === "all" || (kind === "prime") === r.isPrime) &&
    (effort === "all" || r.acq.difficulty <= Number(effort)) &&
    matches(query, r.name, r.type, METHOD_LABEL[r.acq.method]);
  const rows = $derived(viewRows(all, fits, "effort", { vaulted: showVaulted, unavailable: showUnavailable }));
  /** What each switch holds back (or adds, when on) in this view, with the filters as they stand. */
  const counts = $derived(switchCounts(model, all, fits, view === "plat" ? "plat" : "effort"));
  const vaultedCount = $derived(counts.vaulted);
  const unavailableCount = $derived(counts.unavailable);
  // The two views (tabs): both stay drawn once drawn (the other too, in an idle moment after the
  // page is: with the pages opened ahead at start, not on the first visit), the one not chosen
  // hidden and keeping its rows until it's shown again; switching is then only showing it.
  let drawnPlat = $state(false);
  let drawnEffort = $state(false);
  $effect.pre(() => {
    if (view === "plat") drawnPlat = true;
    else if (view === "effort") drawnEffort = true;
  });
  $effect(() => {
    if (!(drawnPlat && drawnEffort)) return whenIdle(() => inBackground(() => (drawnPlat = drawnEffort = true)));
  });
  // Buy with plat lists what platinum buys: a vaulted prime that can only be traded for is just that.
  const platRows = $derived.by(keepWhile(() => view === "plat", () => viewRows(all, fits, "plat", { vaulted: showVaulted, unavailable: showUnavailable })));
  const effortRows = $derived.by(keepWhile(() => view === "effort", () => rows));
  const open = $derived(all.filter((r) => r.acq.available));
  const pts = (rs: MasteryRow[]) => rs.reduce((n, r) => n + r.points, 0);
  const levelRows = $derived(rankingUp(model, open));
  const easyRows = $derived(open.filter((r) => r.acq.difficulty >= 1 && r.acq.difficulty <= 2));

  const columns: Column<MasteryRow>[] = [
    { key: "name", label: "Item", value: (r) => r.name, defaultDesc: false, cell: nameCell, width: "min(19rem, 24%)" },
    // Easiest first; among equally easy things, the one you're closest to having (Saryn with 3 of
    // 4 parts before Loki with 1), then the one worth the most mastery.
    { key: "effort", label: "Effort", value: (r) => r.acq.difficulty, sortValue: effortOrder, cell: effortCell, defaultDesc: false, title: "How hard it is to get: 0 you have it, 1 buy and build … 5 Liches and the like" },
    { key: "points", label: "Mastery", value: (r) => r.points, align: "right", cell: pointsCell, title: "Mastery points at max rank" },
    { key: "how", label: "How to get it", value: (r) => r.acq.how, cell: howCell, sortable: false },
    { key: "buy", spare: true, label: "Buy parts", value: (r) => r.buyFor, align: "right", cell: buyCell, title: "Primes: what the parts you're missing cost on warframe.market, at the daily price (what things sold for, or what sellers ask when few sold)" },
    { key: "parts", minor: true, label: "Parts", value: (r) => (r.status === "level" || !r.partsTotal ? null : `${r.partsOwned}/${r.partsTotal}`), sortValue: (r) => (r.partsTotal ? r.partsOwned / r.partsTotal : null), align: "right" },
    { key: "category", minor: true, label: "Type", value: (r) => r.category, muted: true, defaultDesc: false, cell: kindCell },
    { key: "star", label: "", value: () => null, cell: starCell, sortable: false, align: "right" },
  ];
  const things = (n: number, one = "thing", many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const rings = $derived.by(whileShown("mastery", () => codexRings(model)));
  /** Mastered of everything, each thing once (the All ring's figures). */
  const codex = $derived(ringTotal(rings));
  /** A kind picked in the list lights its ring, when it falls in one. */
  // (Kitguns are in two rings, so they light none.)
  const KIND_RING: Record<string, Group> = { Warframe: "warframes", Necramech: "warframes", Primary: "primary", Secondary: "secondary", Melee: "melee", Zaw: "melee", Companion: "companions", "Companion weapon": "companions", "Railjack Plexus": "companions", Archwing: "archwing", "Arch-Gun": "archwing", "Arch-Melee": "archwing", Amp: "amps", "K-Drive": "kdrives" };
  const lit = $derived(ring ?? KIND_RING[category] ?? null);
  function pickRing(g: Group) {
    ring = lit === g ? null : g;
    category = "all";
  }
  // What the figures don't say: which things, by name, in the category picked on the rings. What
  // you own to rank up (the most mastery first), then the easiest thing to get next.
  const nextLine = $derived.by(() => {
    const inRing = (r: MasteryRow) => lit == null || rowGroups(model, r.unique, r.category).includes(lit);
    const scope = lit == null ? "" : `${rings.find((x) => x.group === lit)?.label ?? ""}: `;
    const level = levelRows.filter(inRing).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name)).map((r) => r.name);
    const [easiest] = open.filter((r) => r.acq.difficulty > 0 && inRing(r)).sort((a, b) => effortOrder(a) - effortOrder(b));
    const said = [level.length ? `rank up ${someNames(level)}` : "", easiest ? `easiest to get next: ${easiest.name}` : ""].filter(Boolean).join(" · ") || "nothing left you can get here";
    return scope ? `${scope}${said}` : said[0].toUpperCase() + said.slice(1);
  });
</script>

{#snippet kindCell(r: MasteryRow)}<Kind kind={r.category} />{/snippet}
{#snippet nameCell(r: MasteryRow)}<Named file={model.imageOf(r.name)} name={r.name} />{/snippet}
{#snippet starCell(r: MasteryRow)}
  {#if model.catalogByUnique.has(r.unique)}
    {@const on = wished.has(r.unique)}
    <button class="star" class:on aria-pressed={on} aria-label={on ? `Remove ${r.name} from your wishlist` : `Add ${r.name} to your wishlist`} title={on ? "On your wishlist (click to remove)" : "Add to your wishlist"} onclick={(e) => { e.stopPropagation(); toggleWish(r.unique); }}>
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 1.6l1.9 4.1 4.5.5-3.4 3 1 4.4L8 11.4l-4 2.2 1-4.4-3.4-3 4.5-.5z" /></svg>
    </button>
  {/if}
{/snippet}
{#snippet effortCell(r: MasteryRow)}<span class="ecell"><Effort acq={r.acq} /></span>{/snippet}
{#snippet pointsCell(r: MasteryRow)}<span class="pts" title={r.estimated ? pointsTitle(r) : undefined}><GameIcon name="mastery" size={14} />{pointsText(r)}</span>{/snippet}
{#snippet buyCell(r: MasteryRow)}{#if r.buyFor != null}<P v={r.buyFor} />{:else}<span class="dim" title={r.isPrime ? "No price for the parts you're missing" : "Only primes' parts are priced here"}>–</span>{/if}{/snippet}
{#snippet howCell(r: MasteryRow)}
  <span class="how" title={r.acq.how}>
    {#if r.isPrime && r.missingParts.length}
      {@const worst = missingChip(r.missingParts)}
      <Avail v={worst} tip={missingChipTip(r.missingParts)} />
    {/if}
    {r.acq.difficulty === 0 ? (r.step ? r.acq.how : stageOf(r).stage === "level" ? "You have it: level it to max rank." : stageTag(r)) : r.acq.how}
  </span>
{/snippet}

{#snippet card(r: MasteryRow, open: () => void)}
  {@const item = model.catalogByUnique.get(r.unique)}
  {@const parts = item && r.status !== "level" && !r.step ? collectionItem(model, item).parts.filter((p) => !p.resource) : []}
  <ItemCard hover={r.name} title={r.name} sub={r.category} fallback={kindIcon(r.category, r.name)} image={item?.imageName ?? model.imageOf(r.name)} markPrime onopen={open} fav={wished.has(r.unique)} onfav={item ? () => toggleWish(r.unique) : undefined}>
    <!-- A modular item's how-to is what What's New's tour lights for "The next step for each". -->
    {#if r.acq.difficulty > 0}<Effort acq={r.acq} />{:else}<p class="chow" title={r.acq.how} data-card={familyOf(r.unique) ? "next-step" : undefined}>{stageText(r)}</p>{/if}
    {#if parts.length}<div class="chips">{#each parts as p, i (i)}<PartChip part={p} size={32} />{/each}</div>{/if}
    {#if r.acq.difficulty > 0}<p class="chow" data-card={familyOf(r.unique) ? "next-step" : undefined} title={r.acq.players ? `${r.acq.how}\n\n${r.acq.players}` : r.acq.how}>{r.stepBrief ?? r.acq.how}</p>{/if}
    {#snippet foot()}
      <!-- One tone per state, as on Foundry and Wishlist: teal filled for one you have (level it), gold outline for a step to take, plain for waiting. -->
      {#if r.status === "level"}<span class="tag" class:mastery={stageOf(r).stage === "level" || !!r.step} class:ok={stageOf(r).stage === "claim" && !r.step} title={r.step ? r.acq.how : undefined}>{stageTag(r)}</span>{:else if r.step}<span class="tag" class:ok={r.step !== "claim" || stageOf(r).stage !== "building"} title={r.acq.how}>{stageTag(r)}</span>{:else if r.revive}<span class="tag ok" title={r.acq.how}>Captured · revive it</span>{:else if r.status === "build"}{@const t = readyTag({ tier: r.buildTier === "parts" ? null : r.buildTier, short: r.buildNames }, "card", r.buildShort)}<span class="tag {t.tone}" title={t.title}>{t.label}</span>{/if}
      {#if r.isPrime && r.missingParts.length}
        {@const worst = missingChip(r.missingParts)}
        <Avail v={worst} tip={missingChipTip(r.missingParts)} />
      {/if}
      <span class="grow"></span>
      {@const o = odds(r)}
      {#if o != null && o > 0}<span class="odds" title="Chance the relics you hold give every missing part, cracking each once">{pct(o)}</span>{/if}
      {#if r.buyFor != null}<span class="dim small">{o != null && o > 0 ? "or" : "parts"}</span><P v={r.buyFor} />{/if}
      <span class="pts" title={r.estimated ? pointsTitle(r) : undefined}><GameIcon name="mastery" size={13} />{pointsText(r)}</span>
    {/snippet}
  </ItemCard>
{/snippet}

{#snippet detail(r: MasteryRow)}
  <p class="fullhow"><Effort acq={r.acq} /> <span>{r.acq.how}{#if r.acq.players}<span class="players">{r.acq.players}</span>{/if}</span></p>
  {#if !r.acq.available}<p class="small cant">{r.acq.tradeOnly ? "Vaulted, and some of what's missing drops from no relic you can farm or hold: only from other players right now." : "Can't be obtained right now."}</p>{/if}
  {#if r.missingParts.length}
    <p class="small dim legend">Relics that drop each missing part; the one Varzia sells first, then yours, vaulted ones dashed.</p>
    <div class="missing">
      {#each r.missingParts as p (p.name)}
        <div class="mp">
          <div class="mp-head"><Thumb file={model.imageOf(p.name)} name={p.name} size={24} /><strong>{p.name}</strong> <Avail v={p.availability} /> <P v={model.price(p.name)} /></div>
          <div class="relics">
            {#each p.sources.slice(0, 10) as s (s.base)}
              <span class="relic" class:have={s.owned > 0} class:vaulted={s.kind === "vaulted"} use:info={s.base}>
                {s.base}<small>{s.rarity}</small>{#if s.owned}<em>you have {s.owned}</em>{/if}{#if s.varzia}<i>Varzia</i>{:else if s.kind === "vaulted"}<i>vaulted</i>{/if}
              </span>
            {/each}
            {#if p.sources.length > 10}<span class="dim small">+{p.sources.length - 10} more</span>{/if}
          </div>
        </div>
      {/each}
    </div>
  {/if}
  <div class="links">
    <button class="link" aria-busy={links.isOpening(r.wiki ?? wikiUrl(r.name))} onclick={() => openUrl(r.wiki ?? wikiUrl(r.name))}><Opening url={r.wiki ?? wikiUrl(r.name)}>Wiki ↗</Opening></button>
    {#if r.isPrime}<button class="link" aria-busy={links.isOpening(marketUrl(`${r.name} Set`))} onclick={() => openUrl(marketUrl(`${r.name} Set`))}><Opening url={marketUrl(`${r.name} Set`)}>warframe.market ↗</Opening></button>{/if}
  </div>
{/snippet}

<!-- With no inventory read, no figures and no rings: they would count an empty collection as yours. -->
{#snippet band()}
  {#if masteryRank != null}
    <Stat label="Your rank" tone="gold" note={`${rankLabel(masteryRank)} from ${rankThreshold(masteryRank).toLocaleString("en")} · ${rankLabel(masteryRank + 1)} at ${rankThreshold(masteryRank + 1).toLocaleString("en")} total mastery`} title={`${rankLabel(masteryRank + 1)} takes ${(rankThreshold(masteryRank + 1) - rankThreshold(masteryRank)).toLocaleString("en")} mastery more than ${rankLabel(masteryRank)}. The game doesn't say how far into the rank you are, so the figures below are what's left to earn, not what's left to the next rank.`}>{rankLabel(masteryRank)}</Stat>
  {/if}
  <!-- The Codex as a whole: what you've mastered of everything that gives mastery, as the All ring counts it. -->
  <Stat label="Mastered" note={`of ${codex.total.toLocaleString("en")} things that give mastery`}><span class="codex"><Vessel key="mastery.codex" value={codex.mastered} max={codex.total} label="Mastered of everything that gives mastery">{#snippet figure(n)}<span class="cfig">{Math.round(n).toLocaleString("en")}</span>{/snippet}</Vessel></span></Stat>
  <Stat label="Ranking up" note={`${things(levelRows.length)} in your arsenal, not yet at max rank`}><GameIcon name="mastery" size={30} /><Count value={pts(levelRows)} /></Stat>
  <Stat label="Easy to get" note={`${things(easyRows.length)}: buy and build, or an easy boss`}><GameIcon name="mastery" size={30} /><Count value={pts(easyRows)} /></Stat>
  <Stat label="Left to master" tone="dim" note={`${things(open.length)} you can still get`}><GameIcon name="mastery" size={30} /><Count value={pts(open)} /></Stat>
{/snippet}
{#snippet hero()}<CodexRings {rings} {lit} onpick={pickRing} all={{ onpick: () => { ring = null; category = "all"; }, action: "Click to show every kind" }} action={(r) => (lit === r.group ? "Click to show every kind" : `Click to show only ${r.label.toLowerCase()} left to master`)} line={nextLine} />{/snippet}
<div class="page"><div class="page-inner">
  <PageHead title="Mastery" help={{ band: "mastery.band", hero: "mastery.codex" }} brief={view === "plat" ? "What platinum buys toward mastery." : view === "adversary" ? "Every Kuva, Tenet and Coda weapon." : "What's left to master, easiest first."} blurb={view === "plat" ? "What platinum gets you that you haven’t mastered, cheapest first." : view === "adversary" ? "Every Kuva, Tenet and Coda weapon: which you hold and have mastered, and what going for one takes." : "Everything you haven’t mastered, easiest first."} band={why ? undefined : band} hero={why ? undefined : hero} />
  {#if why}<EmptyNote {why} />{/if}

  <!-- The page's two modes as tabs, then the filters: the box first, the kind, the rest folded. -->
  <div class="views"><Tabs bind:value={view} label="Mastery view" options={[{ v: "effort", label: "Easiest first", title: "Everything you haven't mastered, by how hard it is to get" }, { v: "plat", label: "Buy with plat", title: "What platinum gets you, cheapest first: the parts or items to buy, with a buy order a click away" }, { v: "adversary", label: "Adversary weapons", title: "Every Kuva, Tenet and Coda weapon: held, mastered or still to get, the mods each adversary takes and where to start" }]} /></div>
  {#snippet filters()}
  <input type="search" aria-label="Filter items by name" title="Shows only what matches what you type" placeholder="Filter items…" bind:value={query} />
  <select bind:value={category} onchange={() => (ring = null)} aria-label="Kind" title="Which kind of item">
    <option value="all">All kinds</option>
    {#each categories as c (c)}<option value={c}>{c}</option>{/each}
  </select>
  <Seg label="Prime" bind:value={kind} options={[{ v: "all", label: "All", title: "Everything you haven't mastered" }, { v: "prime", label: "Prime", title: "Primes only: parts from relics or other players" }, { v: "normal", label: "Non-prime", title: "Everything else: the Market, drops, syndicates, the dojo…" }]} />
  <!-- In plain sight, each with how many it holds back (or adds) with the filters as they stand. -->
  {#if view !== "plat"}<label class="vaulted" title={`Vaulted primes you can only get by trading for a missing part: no relic in the drop tables, at Varzia or of yours drops it. ${vaultedCount} ${showVaulted ? "shown" : "held back"} with these filters. A vaulted prime is always listed when you can build it or hold the relics for every missing part.`}><input type="checkbox" bind:checked={showVaulted} />Vaulted <span class="n">{vaultedCount}</span></label>{/if}
  <Chip bind:on={showUnavailable} label={`Show unavailable · ${unavailableCount}`} title={`Founders items, past events and the like: things you can't get right now. ${unavailableCount} ${showUnavailable ? "shown" : "held back"} with these filters.`} />
  <Fold active={effort !== "all" ? 1 : 0} reset={() => (effort = "all")}>
    <Seg label="Effort" bind:value={effort} options={[{ v: "all", label: "All" }, { v: "2", label: "Easy", title: "Level it, buy and build, easy bosses" }, { v: "3", label: "Moderate", title: "Up to relics, quests, bounties and low syndicate ranks" }, { v: "4", label: "Hard", title: "Everything but Liches, Sisters, Coda and the nearly unobtainable" }]} />
  </Fold>
  <HelpMark part="mastery.filters" />
  {/snippet}
  <!-- Easiest first draws these in its list's own row (Browse); the plat view has no list row; the adversary view has filters of its own. -->
  {#if view === "plat" || (view === "effort" && !drawnEffort)}<div class="bar">{@render filters()}</div>{/if}

  <!-- Both views stay drawn once drawn, the other hidden (see the script). -->
  {#if drawnPlat}
    <div class="view swap" class:off={view !== "plat"} use:fresh={view === "plat"} in:arrive={{ y: 0 }}><PlatMastery {model} rows={platRows} {wished} onwish={toggleWish} clear={filtered ? clear : null} /></div>
  {/if}
  {#if view === "adversary"}
    <div class="view swap" in:arrive={{ y: 0 }}><AdversaryView {model} /></div>
  {/if}
  {#if drawnEffort}
    <div class="view swap" class:off={view !== "effort"} use:fresh={view === "effort"} in:arrive={{ y: 0 }}><Browse filters={view === "effort" ? filters : undefined} id="mastery" heading="Not mastered yet, easiest first" rows={effortRows} {columns} key={(r) => r.unique} bind:sort {detail} {card} title={(r) => r.name} onopen={(r) => (model.catalogByUnique.has(r.unique) ? details.open(r.unique) : null)} clear={filtered ? clear : null} empty="Nothing left to master here." /></div>
  {/if}
</div></div>

<style>
  /* The view not chosen: drawn (its rows kept) but not displayed. Not `content-visibility: hidden`:
     WebKitGTK drops the layout of such a subtree anyway, and still restyles every element in it
     whenever the page is shown or hidden (the pane's visibility is inherited), about 20 ms for the
     platinum view's 60 rows on each switch to or from Mastery. Showing it again costs the same
     either way. */
  .view.off { display: none; }
  .views { margin-bottom: .8rem; }
  .missing { display: grid; gap: .9rem; }
  .mp-head { display: flex; gap: .6rem; align-items: center; margin-bottom: .4rem; }
  .relics { display: flex; flex-wrap: wrap; gap: .3rem; padding-left: calc(24px + .6rem); }
  .relic { font-family: var(--face-register); font-size: .77rem; letter-spacing: .06em; padding: .18rem .45rem; border: 1px solid var(--rule-bright); color: var(--platinum-dim); }
  .relic small { margin-left: .3rem; color: var(--platinum-deep); }
  .legend { margin: 0 0 .5rem; }
  .relic em { font-style: normal; margin-left: .35rem; color: var(--gold); font-weight: 600; }
  .relic.have { border-color: var(--gold-dim); color: var(--platinum); }
  .relic.vaulted { opacity: .7; border-style: dashed; }
  .relic i { font-style: normal; font-family: var(--face-register); font-size: .72rem; letter-spacing: .1em; text-transform: uppercase; color: var(--gold-dim); margin-left: .4rem; }
  .chips { display: flex; flex-wrap: wrap; gap: .4rem; }
  .chow { margin: 0; display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; font-size: .78rem; line-height: 1.35; color: var(--platinum-dim); }
  .grow { flex: 1; }
  .odds { font-family: var(--face-mark); font-weight: 700; color: var(--gold); }
  .pts { display: inline-flex; align-items: center; gap: .3rem; font-variant-numeric: tabular-nums; }
  .how { display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; font-size: .8rem; line-height: 1.35; color: var(--platinum-dim); min-width: 18rem; max-width: 46rem; }
  :global(html[data-room~="lt760"]) .how { min-width: 10rem; }
  /* Little room: in the list, the pips and the icon say how hard (the word is in the tooltip). */
  :global(html[data-room~="lt760"]) .ecell :global(.word) { display: none; }
  /* Half a screen: the table fits without scrolling sideways (the star column stays in view). */
  :global(html[data-room~="lt1100"]) .how { min-width: 12rem; }
  :global(html[data-room~="lt950"]) .how { min-width: 8rem; }
  .fullhow { display: flex; gap: 1rem; align-items: baseline; margin: 0 0 .8rem; max-width: 80ch; line-height: 1.45; }
  .cant { color: var(--gold); }
  .vaulted { display: inline-flex; align-items: center; gap: .45rem; cursor: pointer; font-size: .88rem; color: var(--platinum); white-space: nowrap; }
  .vaulted .n { font-variant-numeric: tabular-nums; color: var(--platinum-deep); }
  .links { display: flex; gap: 1.2rem; margin-top: .9rem; }
  .star { display: inline-grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 0; background: none; line-height: 0; color: var(--platinum-deep); }
  .star:active:not(:disabled) { background: none; }
  .star svg { fill: none; stroke: currentColor; stroke-width: 1.2; }
  .star:hover, .star.on { color: var(--gold); }
  .star.on svg { fill: var(--gold); }
  .players { display: block; margin-top: .35rem; font-size: .82rem; color: var(--platinum-deep); }
  .codex { display: flex; flex: 1; min-width: 9rem; }
  .codex :global(.meter) { flex: 1; }
</style>
