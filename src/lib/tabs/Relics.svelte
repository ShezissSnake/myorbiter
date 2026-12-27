<script lang="ts">
  import { mkt } from "../marketStore.svelte";
  import { noInventoryRead } from "../core/listGuard";
  import { emptyText, fullModeOff } from "../core/fullModeOff";
  import { nextStep } from "../nextStep.svelte";
  import { links, openUrl } from "../links.svelte";
  import Opening from "../ui/Opening.svelte";
  import { info } from "../hover.svelte";
  import { takeIntent } from "../intent.svelte";
  import { dropSpots, wishlistRelics } from "../core/wishlist";
  import { placeName } from "../core/describe";
  import { ERAS, fissureEra, type Model } from "../core/model";
  import { relicRows, unknownRelics, vaultedLine, type RelicRow } from "../core/views";
  import { relicParts, unheldParts, unheldWords, type PartGroup } from "../core/relicChance";
  import { BARO, BARO_VISIT_RELICS } from "../core/relicKinds";
  import type { RelicSource } from "../core/model";
  import type { Fissure } from "../core/types";
  import { marketUrl } from "../backend";
  import Browse from "../ui/Browse.svelte";
  import ItemCard from "../ui/ItemCard.svelte";
  import { imageUrl } from "../backend";
  import P from "../ui/P.svelte";
  import Named from "../ui/Named.svelte";
  import Thumb from "../ui/Thumb.svelte";
  import Avail from "../ui/Avail.svelte";
  import Chip from "../ui/Chip.svelte";
  import Seg from "../ui/Seg.svelte";
  import Stat from "../ui/Stat.svelte";
  import HelpMark from "../ui/HelpMark.svelte";
  import PageHead from "../ui/PageHead.svelte";
  import { eraTint, matches, matchesNames, namesHolding, nameSet, type Column } from "../ui/table";
  import Owned from "../ui/Owned.svelte";
  import { expectedBest } from "../core/advice";
  import { guessShort, leansWords } from "../core/crackWords";
  import { fissureState } from "../core/worldAge";
  import ListButton from "../ui/ListButton.svelte";
  import GameIcon, { eraIcon, type GameIconName } from "../ui/GameIcon.svelte";
  import Foe from "../ui/Foe.svelte";
  import Mission from "../ui/Mission.svelte";
  import Count from "../ui/Count.svelte";
  import RelicPlate from "../ui/RelicPlate.svelte";
  import { whileShown, whileShownEvery } from "../pane.svelte";

  import type { AdviceSettings } from "../backend";
  import { typed } from "../typed.svelte";
  // Solo or radshare is one setting, shared with the Planner.
  // wishlist: what you starred; relics that drop a part for it are marked.
  let { model, advice = $bindable(), wishlist = [], masteryRank = null, liveAt = null, liveError = null, liveRead = true }: { model: Model; advice: AdviceSettings; wishlist?: string[]; masteryRank?: number | null; liveAt?: number | null; liveError?: string | null; liveRead?: boolean } = $props();
  /** Full mode is off and nothing was read: the empty texts say so instead of "press Sync". */
  const offFull = $derived(fullModeOff(mkt.fullMode, noInventoryRead(model)));
  /** Why there is nothing to show, and the one step (core/emptyWhy.ts); null once an inventory was read. */
  const why = $derived(nextStep.why("relics", model));
  const forWish = $derived.by(whileShown("relics", () => wishlistRelics(model, wishlist)));
  const wishTitle = (base: string) => `For your wishlist: ${(forWish.get(base) ?? []).map((x) => x.part).join(", ")}`;

  let era = $state<string>("all");
  let vault = $state<"all" | "vaulted" | "farmable" | "resurgence">("all");
  // A link that asked for an era or Varzia's relics (Home's fissures, Varzia's card).
  $effect(() => {
    const want = takeIntent("relics");
    if (!want) return;
    query = want.q ?? "";
    // Ctrl+K asked for one relic: that one, not Lith A10 with Lith A1. Typing in the field searches as usual.
    exactBase = want.q ?? null;
    neededOnly = false;
    era = want.era ?? "all";
    vault = want.vault === "resurgence" || want.vault === "vaulted" || want.vault === "farmable" ? want.vault : "all";
  });
  let neededOnly = $state(false);
  let exactBase = $state<string | null>(null);
  let query = $state("");
  /** What the list is filtered on: the box, a moment later while you type (typed.svelte.ts). */
  const q = $derived.by(typed(() => query));
  let sort = $state({ key: "evI", desc: true });
  /** Solo: one crack, your own reward. Radshare: four of the same relic, you pick the best of four. */
  // While hidden, these keep what they were (lib/pane.svelte.ts): the Planner's squad or the ducat rate redraws this page on its next visit.
  const squad = $derived.by(whileShown("relics", () => (advice.squad > 1 ? 4 : 1)));

  const r1 = (x: number) => Math.round(x * 10) / 10;
  const evI = (r: RelicRow) => (r.evIntact == null ? null : squad === 1 ? r.evIntact : r1(expectedBest(r.outIntact, squad)));
  const evR = (r: RelicRow) => (r.evRadiant == null ? null : squad === 1 ? r.evRadiant : r1(expectedBest(r.outRadiant, squad)));
  const gain = (r: RelicRow) => {
    const i = evI(r);
    const g = evR(r);
    return i == null || g == null ? null : r1(g - i);
  };
  const pctFmt = (x: number | undefined) => (x == null ? "—" : `${Math.round(x * 10) / 10}%`);

  const all = $derived.by(whileShown("relics", () => relicRows(model, { platPerDucat: advice.platPerDucat })));
  /** Every relic's rewards by name, held or not: typing one whole shows the relics that hold that item, not longer names containing its words. */
  const itemNames = $derived(nameSet(model.sourcesByReward.keys()));
  /** The rewards of an open relic the search found, marked so it's clear why the relic is listed (none when its own name matched). */
  const found = (r: RelicRow): string[] => (!q.trim() || matchesNames(q, [r.base]) ? [] : namesHolding(q, r.rewards.map((x) => x.name), itemNames));
  const rows = $derived(
    all.filter(
      (r) =>
        (era === "all" || r.era === era) &&
        (vault === "all" || (vault === "resurgence" ? r.varzia : vault === "vaulted" ? r.kind === "vaulted" : !r.vaulted)) &&
        (!neededOnly || r.neededCount > 0) &&
        (exactBase && q === exactBase ? r.base === exactBase : matchesNames(q, [r.base, ...r.rewards.map((x) => x.name)], itemNames)),
    ),
  );

  /** What each relic's card names: the parts the search found, then the ones needed, with their chance. */
  const partsOf = $derived(new Map(all.map((r) => [r.base, relicParts(model, r, found(r), squad)])));
  /** The search found a part, not only relics by their own name: the chance sorted on is that part's. */
  const byPart = $derived([...partsOf.values()].some((p) => p.found));
  const chanceOf = (r: RelicRow) => (byPart ? partsOf.get(r.base)?.found : partsOf.get(r.base)?.need)?.any ?? null;
  /** Several refinements held: a chance says which of them it is for. */
  const mixed = (r: RelicRow) => Object.values(r.owned).filter((n) => n > 0).length > 1;
  /** A search for a part no relic held drops: the relics that do (core/relicChance.ts). Whatever the other filters are: they hide none. */
  const unheld = $derived(rows.length || !q.trim() || all.some((r) => matchesNames(q, [r.base])) ? null : unheldParts(model, (names) => namesHolding(q, names, itemNames)));
  const unheldText = $derived(unheld ? unheldWords(unheld.what, q, noInventoryRead(model), unknownRelics(model).reduce((n, u) => n + u.total, 0)) : null);
  /** Parts named at first, and relics for each: a search for one word can find hundreds. */
  const UNHELD_PARTS = 6;
  const UNHELD_RELICS = 12;
  /** The search whose whole list was asked for. */
  let wholeFor = $state<string | null>(null);
  const whole = $derived(wholeFor === q);
  const unheldCut = $derived(!!unheld && (unheld.parts.length > UNHELD_PARTS || unheld.parts.some((p) => p.relics.length > UNHELD_RELICS)));
  /** The open relic's sheet: a card's, or one of the relics not held listed after a search. */
  let opened = $state<RelicRow | null>(null);
  const openRelic = (base: string) => (opened = relicRows(model, { includeUnowned: true, platPerDucat: advice.platPerDucat }).find((r) => r.base === base) ?? null);
  /** A chance on a card: to a tenth, as the relic's sheet has it; 100% only for a certainty. */
  const chanceText = (x: number | null) => (x == null ? "unknown" : x < 100 && x >= 99.95 ? "99.9%" : pctFmt(x));

  // Active fissures, grouped by era, from api.warframestat.us. The feed can lag and still list
  // fissures that have closed, so only the ones still open count, against a clock that ticks.
  let now = $state(Date.now());
  $effect(() => whileShownEvery("relics", 30_000, () => (now = Date.now()), () => now));
  const feed = $derived(model.live.fissures);
  /** An empty list after an outage is out of date, not "no fissure now" (as Home's board says). */
  const fissureNow = $derived(fissureState(feed, { at: liveAt, error: liveError, read: liveRead }, now));
  const fissures = $derived((feed ?? []).filter((f) => new Date(f.expiry).getTime() > now));
  /** Omnia fissures take a Lith, Meso, Neo or Axi relic, so they're listed under each of those. */
  const omnia = $derived(fissures.filter((f) => f.tier === "Omnia"));
  /** Void Storms (Railjack): in the total of open fissures, on no era's card. */
  const stormCount = $derived(fissures.filter((f) => f.isStorm).length);
  const byEra = $derived.by(() => {
    const out = new Map<string, Fissure[]>();
    for (const f of fissures) {
      if (f.tier === "Omnia") continue;
      const list = out.get(f.tier) ?? [];
      list.push(f);
      out.set(f.tier, list);
    }
    return out;
  });
  /** Relics TennoScope's relic data doesn't know yet: counted, but with no rewards to show. */
  const unknown = $derived(unknownRelics(model).filter((u) => matches(q, u.base)));
  const filtering = $derived(era !== "all" || vault !== "all" || neededOnly || !!q.trim());
  function clearFilters() {
    era = "all";
    vault = "all";
    neededOnly = false;
    query = "";
  }
  const ownedEra = (e: string) => all.filter((r) => r.era === e).reduce((n, r) => n + r.total, 0) + unknown.filter((u) => u.era === e).reduce((n, u) => n + u.total, 0);
  const minutesLeft = (f: Fissure) => Math.max(0, Math.round((new Date(f.expiry).getTime() - now) / 60000));
  const left = (f: Fissure) => {
    const m = minutesLeft(f);
    return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
  };
  /** An era's fissures for its hover list: normal ones, then Omnia, Steel Path, Void Storms; soonest to close first. */
  const fissureOrder = (list: Fissure[]) =>
    [...list].sort((a, b) => Number(a.isStorm) - Number(b.isStorm) || Number(a.isHard) - Number(b.isHard) || Number(a.tier === "Omnia") - Number(b.tier === "Omnia") || a.expiry.localeCompare(b.expiry));
  /** The rare reward under a card's name, unless the parts below name it already. */
  const rareSub = (r: RelicRow) => {
    const rare = r.rewards.find((x) => x.rarity === "Rare")?.name;
    const p = partsOf.get(r.base);
    return rare && ![...(p?.found?.parts ?? []), ...(p?.need?.parts ?? [])].some((x) => x.name === rare) ? `Rare · ${rare}` : undefined;
  };

  // Widths for the smallest window (900×500, the table at about 760 px): the relic's picture and
  // name ("Requiem III"), the Resurgence tag and a gain with its percent each fit their column.
  // Owned takes one refinement a line there (Owned.svelte), and needs its fifth of the table where
  // it goes back to one line (from 1100 px of room, 1366×768: "11 intact · 3 radiant"). With
  // Details on, the three minor columns take their room out of the others, and Owned keeps one
  // refinement a line until the wide flag (see .ownedcell below). The chevron keeps what is left.
  const columns: Column<RelicRow>[] = $derived([
    { key: "base", width: "18.3%", label: "Relic", value: (r) => r.base, sortValue: (r) => {
      // "Axi A22" → era order, then letter, then the number padded: A2 < A10 < A22 < B1.
      const [, letter = "", num = "0"] = r.base.split(" ")[1]?.match(/^([A-Za-z]*)(\d*)$/) ?? [];
      return `${ERAS.indexOf(r.era as (typeof ERAS)[number])}${letter}${num.padStart(3, "0")}`;
    }, defaultDesc: false, cell: baseCell },
    { key: "owned", width: "19%", label: "Owned", value: (r) => r.total, cell: ownedCell, align: "right" },
    { key: "vault", width: "14.8%", label: "Vault", value: (r) => r.kind, cell: vaultCell, defaultDesc: false },
    { key: "need", width: "6%", minor: true, label: "Parts you need", value: (r) => r.neededCount || null, align: "right", title: "Rewards that are parts of something you haven't built or mastered (or of a weapon made from it: Akbronco Prime takes two Bronco Primes), and you don't have enough of yet" },
    { key: "chance", width: "8.4%", label: byPart ? "Found part chance" : "Needed part chance", value: chanceOf, align: "right", cell: chanceCell, title: `${byPart ? "The chance that one crack gives what you searched for" : "The chance that one crack gives a part you need, any of them"}, from the copy of yours that is best for it${squad === 1 ? "" : "; for a radshare, that at least one of four cracks does"}` },
    { key: "evI", width: "8.5%", label: squad === 1 ? "Intact" : "Intact ×4", value: evI, align: "right", cell: evICell, title: squad === 1 ? "Average platinum from one crack of the intact relic" : "Average platinum of the best of four intact cracks (a radshare where everyone brings this relic)" },
    { key: "evR", width: "8.5%", label: squad === 1 ? "Radiant" : "Radiant ×4", value: evR, align: "right", cell: evRCell, title: squad === 1 ? "Average platinum from one crack of the radiant relic" : "Average platinum of the best of four radiant cracks" },
    { key: "gain", width: "13%", label: "Radiant gain", value: gain, align: "right", cell: gainCell, title: "How much more a radiant crack is worth than an intact one, on average. Refining costs 100 Void Traces." },
    { key: "ducats", width: "7%", minor: true, label: "Avg ducats", value: (r) => r.evDucatsIntact || null, align: "right", cell: ducatCell },
    { key: "relicPrice", width: "7%", minor: true, label: "Sell relic", value: (r) => r.relicPrice, align: "right", cell: relicPriceCell, title: "warframe.market price of the intact relic" },
    { key: "list", width: "6%", label: "", value: () => null, cell: listCell, sortable: false, align: "right" },
  ]);
</script>

{#snippet baseCell(r: RelicRow)}<Named file={model.imageOf(r.base)} name={r.base} tint={eraTint(r.base)}>{#if forWish.has(r.base)}<span class="tag ok" title={wishTitle(r.base)}>wishlist</span>{/if}{#if r.guesses.length}<span class="tag" title={leansWords(r.guesses)}>guess</span>{/if}</Named>{/snippet}
{#snippet ownedCell(r: RelicRow)}<span class="ownedcell"><Owned owned={r.owned} base={r.base} /></span>{/snippet}
{#snippet vaultCell(r: RelicRow)}<Avail relic v={r.kind} seller={r.seller} />{/snippet}
{#snippet evICell(r: RelicRow)}<P v={evI(r)} />{/snippet}
{#snippet evRCell(r: RelicRow)}<P v={evR(r)} />{/snippet}
{#snippet gainCell(r: RelicRow)}{@const g = gain(r)}{@const i = evI(r)}{#if g != null}<span class="gain" class:big={g >= 2}>+<P v={g} dim={g < 2} />{#if i}<span class="pct">{Math.round((g / i) * 100)}%</span>{/if}</span>{/if}{/snippet}
{#snippet listCell(r: RelicRow)}<ListButton {model} name="{r.base} Relic" />{/snippet}
{#snippet ducatCell(r: RelicRow)}<P v={r.evDucatsIntact || null} d dim />{/snippet}
{#snippet relicPriceCell(r: RelicRow)}<P v={r.relicPrice} dim />{/snippet}
{#snippet chanceCell(r: RelicRow)}{@const c = chanceOf(r)}{#if c != null}<span class="ch">{chanceText(c)}</span>{/if}{/snippet}
{#snippet partGroup(r: RelicRow, g: PartGroup, label: string, tip: string)}
  <div class="pg">
    <div class="pg-head register">
      <span title={tip}>{label}</span>
      <span title={squad === 1 ? "The chance that one crack of your best copy for it gives it" : "The chance that at least one of four cracks gives it (a radshare where everyone brings this relic, as good as your best copy for it)"}>{squad === 1 ? "Chance" : "Chance ×4"}</span>
    </div>
    {#each g.parts as x (x.name)}
      <div class="pl">
        <span class="pl-n" class:need={x.needed} use:info={x.name}>{x.name}{#if x.needed}<span class="sr"> (you need it)</span>{/if}</span>
        <span class="pl-c" title={x.chance == null ? "The relic list has no odds for the copies you hold" : undefined}>{#if mixed(r) && x.refinement}<span class="ref">{x.refinement}</span>{/if}<b>{chanceText(x.chance)}</b></span>
      </div>
    {/each}
    {#if g.parts.length > 1}
      <div class="pl any" title="One crack gives one reward, so this is the chance that it is any of these, from the one copy of yours that is best for it">
        <span class="pl-n">Any of these</span>
        <span class="pl-c">{#if mixed(r) && g.refinement}<span class="ref">{g.refinement}</span>{/if}<b>{chanceText(g.any)}</b></span>
      </div>
    {/if}
  </div>
{/snippet}
{#snippet card(r: RelicRow, open: () => void)}
  {@const parts = partsOf.get(r.base) ?? { found: null, need: null }}
  <ItemCard hover={r.base} title={r.base} sub={rareSub(r)} image={model.imageOf(r.base)} fallback={eraIcon(r.base.split(" ")[0])} artSize={78} owned={r.neededCount > 0} ownedNote={r.neededCount === 1 ? "Drops a part you need" : `Drops ${r.neededCount} parts you need`} tint={eraTint(r.base)} onopen={open}>
    <div class="rw">
      {#each r.rewards as x, i (i)}
        <span class="rwc rar-{x.rarity}" class:need={x.needed} class:done={x.parentMastered && !x.needed} use:info={x.name}>
          <span class="rwc-pic">
          {#if model.imageOf(x.name)}<img src={imageUrl(model.imageOf(x.name) ?? "")} alt="" loading="lazy" decoding="async" onerror={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = "hidden")} />{/if}
          </span>
          {#if x.needed}<i></i>{/if}
        </span>
      {/each}
    </div>
    {#if parts.found}{@render partGroup(r, parts.found, "Found", "What you searched for; a gold dot marks a part you need")}{/if}
    {#if parts.need}{@render partGroup(r, parts.need, parts.found ? "You also need" : "You need", "Parts of something you haven't built or mastered (or of a weapon made from it), and you don't have enough of yet")}{/if}
    <div class="ev">
      <span><span class="register">{squad === 1 ? "Intact" : "Intact ×4"}</span><P v={evI(r)} /></span>
      <span><span class="register">{squad === 1 ? "Radiant" : "Radiant ×4"}</span><P v={evR(r)} /></span>
    </div>
    {#if r.guesses.length}<p class="small dim guessed" title={leansWords(r.guesses)}>{guessShort(r.guesses).replace(/^o/, "O")}</p>{/if}
    {#snippet foot()}
      <Avail relic v={r.kind} seller={r.seller} />
      <Owned owned={r.owned} base={r.base} compact />
      <span class="grow"></span>
      {#if forWish.has(r.base)}<span class="tag ok" title={wishTitle(r.base)}>wishlist</span>{/if}
      <ListButton {model} labelled name="{r.base} Relic" />
    {/snippet}
  </ItemCard>
{/snippet}

<!-- Where a relic comes from: in its sheet, and beside the relics a search for a part not in yours lists. -->
{#snippet getIt(r: Pick<RelicSource, "base" | "kind" | "seller">, spots: { location: string; chance: number }[])}
  {#if spots.length}
    <span class="register">Farm it</span>{#each spots as sp, i (sp.location)}{i ? " · " : ""}{placeName(sp.location)} <span class="dim">{pctFmt(sp.chance)}</span>{/each}
  {:else if r.kind === "vendor"}
    <span class="register">Get it</span>No mission drops it: {r.seller ?? "a trader"} sells it
  {:else if r.kind === "resurgence"}
    <span class="register">Get it</span>From Varzia this rotation, for 1 Aya
  {:else if r.kind === "vaulted"}
    {vaultedLine(model, r.base)}
  {/if}
{/snippet}

{#snippet unheldRelic(x: RelicSource)}<button type="button" class="link rel" aria-label="{x.base} Relic: details" title="{pctFmt(x.chanceIntact)} from an intact relic, {pctFmt(x.chanceRadiant)} from a radiant one" onclick={() => openRelic(x.base)}><GameIcon name={eraIcon(x.base.split(" ")[0])} size={16} />{x.base}</button>{/snippet}

{#snippet detail(r: RelicRow)}
  {@const spots = dropSpots(model.relicGroups.get(r.base)?.byRefinement.Intact?.drops ?? [])}
  {@const hit = found(r)}
  <div class="dhead">
    <Avail relic v={r.kind} seller={r.seller} />
    {#if r.total}<span class="refs">{#each Object.entries(r.owned).filter(([, n]) => n > 0) as [ref, n] (ref)}<span><b>{n}</b> {ref}</span>{/each}</span>{:else}<span class="dim small">None held</span>{/if}
    {#if r.relicPrice != null}<span class="dim small">sells for</span><P v={r.relicPrice} />{/if}
    <span class="grow"></span>
    {#if r.total}<ListButton {model} name="{r.base} Relic" />{/if}
  </div>
  {#if spots.length || r.kind !== "farmable"}<p class="small farm" class:dim={r.kind === "vaulted"}>{@render getIt(r, spots)}</p>{/if}
  <table class="rewards">
    <thead>
      <tr>
        <th>Reward</th><th>Rarity</th>
        <th class="right" title="Chance from an intact relic">Intact</th><th class="right" title="Chance from a radiant relic">Radiant</th>
        <th class="right" title="How many you hold">Held</th><th class="right">Price</th><th class="right">Ducats</th>
      </tr>
    </thead>
    <tbody>
      {#each r.rewards as x (x.name)}
        <tr class:need={x.needed} class:done={x.parentMastered && !x.needed} class:found={hit.includes(x.name)}>
          <td><div class="rn"><span class="rn-name" use:info={x.name}><Thumb file={model.imageOf(x.name)} size={22} /><span>{x.name}</span></span>{#if hit.includes(x.name)}<span class="tag ok" title="What you searched for">found</span>{/if}{#if x.needed}<span class="tag warn">need</span>{:else if x.parentMastered}<span class="register mastered" title="You've mastered what this builds">mastered</span>{/if}</div></td>
          <td class="rar rar-{x.rarity}">{x.rarity}</td>
          <td class="dim right">{pctFmt(x.chance)}</td>
          <td class="right r-chance">{pctFmt(x.chanceRadiant)}</td>
          <td class="dim right">{x.owned || ""}</td>
          <td class="right"><P v={x.price} /></td>
          <td class="right"><P v={x.ducats} d dim /></td>
        </tr>
      {/each}
    </tbody>
  </table>
  <div class="detail-foot">
    <p class="small dim">
      Average per crack, solo: intact <P v={r.evIntact} />, radiant <P v={r.evRadiant} />. Best of a four-relic radshare:
      intact <P v={r.evIntact == null ? null : r1(expectedBest(r.outIntact, 4))} />, radiant <P v={r.evRadiant == null ? null : r1(expectedBest(r.outRadiant, 4))} />.
      Kuva, Riven Slivers and Forma count as nothing.{#if r.guesses.length}{" "}{leansWords(r.guesses)}.{/if}
    </p>
    <button class="link" aria-busy={links.isOpening(marketUrl(`${r.base} Relic`))} onclick={() => openUrl(marketUrl(`${r.base} Relic`))}><Opening url={marketUrl(`${r.base} Relic`)}>warframe.market ↗</Opening></button>
  </div>
{/snippet}

<div class="page"><div class="page-inner">
  <PageHead title="Relics" brief="Your relics and what one crack is worth." blurb="Your relics, and what one crack of each is worth: each reward at its price, or its ducats at your rate (Prime parts) when that's more or its price is only what sellers ask." help={{ band: "relics.band", hero: "relics.plate" }}>
    {#snippet band()}
      {@const filtered = rows.length !== all.length}
      <Stat label="Relics" note={filtered ? "Matching the filters" : unknown.length ? `All refinements, with ${unknown.reduce((n, u) => n + u.total, 0)} not in the relic list` : "Across all refinements"}>
        <Count value={rows.reduce((n, r) => n + r.total, 0) + (filtered ? 0 : unknown.reduce((n, u) => n + u.total, 0))} />
      </Stat>
      <Stat label="Vaulted kinds" tone="gold" note="No new copies now"><Count value={rows.filter((r) => r.kind === "vaulted").length} /></Stat>
      <Stat label="With parts you need" note="Worth cracking"><Count value={rows.filter((r) => r.neededCount).length} /></Stat>
    {/snippet}
    {#snippet hero()}<RelicPlate {model} {masteryRank} {era} onera={(e) => (era = era === e ? "all" : e)} />{/snippet}
  </PageHead>
  <div class="era-head">
    <h2 class="register">Eras</h2>
    <span class="dim small">{fissures.length ? "Pick an era to see the relics you can crack in its fissures right now. Hover for the missions." : fissureNow === "old" ? "The fissure list is out of date (it hasn't been refreshed, or every fissure in it has closed); pick an era to filter." : feed ? "No fissures are open right now (the feed may be catching up); pick an era to filter." : "Live fissures are unavailable (api.warframestat.us didn't answer); pick an era to filter."}</span>
    <HelpMark part="relics.eras" />
  </div>
  <section class="eras" aria-label="Eras">
    <button class="era all" class:on={era === "all"} aria-pressed={era === "all"} onclick={() => (era = "all")}>
      <strong><GameIcon name="void-tear" size={22} />All</strong>
      <span class="dim small" title={stormCount ? "The era cards count normal and Steel Path fissures; Void Storms are Railjack missions" : undefined}>{fissures.length ? `${fissures.length} fissure${fissures.length === 1 ? "" : "s"} open${stormCount ? `, ${stormCount} of them Void Storms` : ""}` : "every era"}</span>
      <span class="small">you have {(all.reduce((n, r) => n + r.total, 0) + unknown.reduce((n, u) => n + u.total, 0)).toLocaleString("en")}</span>
    </button>
    {#each ERAS.filter((e) => ownedEra(e) > 0 || byEra.has(e)) as e (e)}
      {@const list = [...(byEra.get(fissureEra(e)) ?? []), ...(e === "Requiem" ? [] : omnia)]}
      <div class="era-cell">
        <button class="era" class:on={era === e} aria-pressed={era === e} style:--tint={eraTint(e)} onclick={() => (era = era === e ? "all" : e)}>
          <strong><GameIcon name={eraIcon(e)} size={22} /><span class="en">{e}</span></strong>
          <span class="dim small counts">
            {#if list.length}
              <!-- As Home counts them: the fissures this era's relics open in (Axi for Vanguard), normal + Steel Path; Omnia ones apart. -->
              {@const own = (byEra.get(fissureEra(e)) ?? []).filter((f) => !f.isStorm)}
              {@const sp = own.filter((f) => f.isHard).length}
              {@const om = e === "Requiem" ? 0 : omnia.filter((f) => !f.isStorm).length}
              {#if own.length - sp}<span title="Normal {fissureEra(e)} fissures open now">{own.length - sp} fissure{own.length - sp === 1 ? "" : "s"} open</span>{/if}{#if sp}<span class="sp" title="Steel Path {fissureEra(e)} fissures open now"><GameIcon name="steel-essence" size={11} />{sp} Steel Path</span>{/if}
              {#if om}<span class="om" title="Omnia fissures take a Lith, Meso, Neo or Axi relic (not Requiem)"><GameIcon name="void-tear" size={11} />{om} Omnia</span>{/if}
            {:else}<span title={fissureNow === "unknown" ? "The fissure list (api.warframestat.us) hasn't answered" : fissureNow === "old" ? "The fissure list is out of date: every fissure in it has closed, or it wasn't refreshed" : undefined}>{fissureNow === "unknown" ? "fissures unknown" : fissureNow === "old" ? "list out of date" : "no fissure now"}</span>{/if}
          </span>
          <span class="small">you have {ownedEra(e).toLocaleString("en")}</span>
        </button>
        {#if list.length}
          <div class="fz" role="tooltip">
            <div class="register">{fissureEra(e)} fissures now</div>
            {#each fissureOrder(list) as f (f.id)}
              <div class="fz-row">
                <span class="fz-type"><Mission type={f.missionType} storm={f.isStorm} size={12} /> {f.missionType}</span>
                <span class="fz-node">{f.node} <Foe enemy={f.enemy} size={12} name={false} /></span>
                <span class="fz-kind">{#if f.isStorm}<span class="tag"><GameIcon name="railjack" size={11} /> Void Storm</span>{:else if f.isHard}<span class="tag ok"><GameIcon name="steel-essence" size={11} /> Steel Path</span>{/if}{#if f.tier === "Omnia"}<span class="tag" title="Takes a Lith, Meso, Neo or Axi relic"><GameIcon name="void-tear" size={11} /> Omnia</span>{/if}</span>
                <span class="fz-t">{left(f)}</span>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    {/each}
  </section>
  {#snippet filters()}
  <Seg label="Show" bind:value={vault} options={[{ v: "all", label: "All", title: "Every relic you hold" }, { v: "vaulted", label: "Vaulted", title: "Relics that drop nowhere now and that no trader sells: no new copies, so they tend to sell for more" }, { v: "farmable", label: "Farmable", title: "Relics that still drop in missions, or that a trader sells" }, { v: "resurgence", label: "Varzia", title: "Relics Varzia sells this rotation (Prime Resurgence), for 1 Aya each" }]} />
  <Chip bind:on={neededOnly} label="Has parts I need" title="Only relics that drop a part for something you haven't built or mastered, or for a weapon made from it (Akbronco Prime takes two Bronco Primes)" />
  <Seg label="Squad" bind:value={advice.squad} options={[{ v: 1, label: "Solo", title: "One crack, your own reward" }, { v: 4, label: "Radshare", title: "Four players crack the same relic and you pick the best of the four rewards" }]} />
  <input type="search" aria-label="Filter relics by name or reward" title="Shows only what matches what you type" placeholder="Relic or reward…" bind:value={query} />
  <HelpMark part="relics.filters" />
  {/snippet}

  <Browse {filters} bind:opened fixed id="relics" heading="Relics" {rows} {columns} key={(r) => r.base} tint={(r) => eraTint(r.base)} bind:sort {detail} {card} title={(r) => `${r.base} Relic`} min="21rem" clear={filtering && !unheld ? clearFilters : null} empty={unheldText ?? emptyText("No relics read yet: press Sync while Warframe is running, and yours go on display here.", offFull)} why={unheld ? null : why} />
  {#if unheld}
    <section class="unheld" aria-label="Relics that drop it">
      <div class="uh-head">
        <h2 class="register">Relics that drop {unheld.parts.length === 1 ? "it" : "them"}</h2>
        <button class="link" title="Clear the search and put the filters back as they were" onclick={clearFilters}>Clear the search</button>
        <HelpMark part="relics.unheld" />
      </div>
      {#each whole ? unheld.parts : unheld.parts.slice(0, UNHELD_PARTS) as p (p.name)}
        {@const shown = whole ? p.relics : p.relics.slice(0, UNHELD_RELICS)}
        {@const got = shown.filter((x) => x.kind !== "vaulted")}
        {@const gone = shown.filter((x) => x.kind === "vaulted")}
        {@const visits = gone.filter((x) => BARO_VISIT_RELICS.has(x.base))}
        {@const prime = model.partByName.get(p.name)?.[0]}
        <div class="uh">
          <h3><span class="rn-name" use:info={p.name}><Thumb file={model.imageOf(p.name)} size={22} /><span>{p.name}</span></span></h3>
          {#each got as x (x.base)}
            {@const spots = dropSpots(model.relicGroups.get(x.base)?.byRefinement.Intact?.drops ?? [])}
            <div class="uh-row">
              {@render unheldRelic(x)}
              <Avail relic v={x.kind} seller={x.seller} />
              <span class="uh-odds dim">{pctFmt(x.chanceIntact)} intact · {pctFmt(x.chanceRadiant)} radiant</span>
              <span class="farm">{#if spots.length || x.kind !== "farmable"}{@render getIt(x, spots)}{:else}<span class="dim">Still drops; where isn't in the relic list</span>{/if}</span>
            </div>
          {/each}
          {#if gone.length}
            <p class="uh-gone">
              <Avail relic v="vaulted" />
              {#each gone as x (x.base)}{@render unheldRelic(x)}{/each}
              <span class="dim">{gone.length === 1 ? "It drops nowhere now: trade for it" : "They drop nowhere now: trade for one"}{!got.length && prime ?", or for the part" : ""}{visits.length ? `. ${BARO} sells ${visits.map((x) => x.base).join(" and ")} on some visits` : ""}</span>
            </p>
          {/if}
          <!-- Relics made for her shop may not be in the relic list: then only the item says she has it (partAvailability). -->
          {#if prime && model.inResurgence(prime.parentUnique) && !p.relics.some((x) => x.varzia)}<p><Avail v="resurgence" /> Varzia has {prime.parentName} this rotation, for Aya or Regal Aya</p>{/if}
          {#if p.relics.length > shown.length}<p class="dim">and {p.relics.length - shown.length} more relics</p>{/if}
        </div>
      {/each}
      {#if unheldCut && !whole}<button class="link" onclick={() => (wholeFor = q)}>{unheld.parts.length > UNHELD_PARTS ? `Show all ${unheld.parts.length} parts and their relics` : "Show every relic"}</button>{/if}
    </section>
  {/if}
  {#if unknown.length}
    <div class="unknown">
      <HelpMark part="relics.unknown" corner />
      <div class="register">Not in the relic data yet</div>
      <p class="small">
        {unknown.reduce((n, u) => n + u.total, 0)} of your relics aren't in the drop tables or TennoScope's relic list yet, so their rewards
        and value can't be worked out. They move up into the table once either has them.
      </p>
      <p class="small names">{#each unknown as u, i (u.base)}{i ? " · " : ""}<span class="unk" use:info={u.base}>{u.base}</span>&nbsp;<span class="dim">×{u.total}</span>{/each}</p>
    </div>
  {/if}
</div></div>

<style>
  /* Owned in the table with Details on: Avg ducats and Sell relic narrow it (to about 168 px at
     1366×768), so one refinement a line there too, as under 1100 px of room (Owned.svelte), until
     the wide flag. Planner's and the Guide's Owned are not touched. */
  :global(html[data-details]:not([data-room~="ge1700"])) .ownedcell :global(.owned) { white-space: normal; flex-wrap: wrap; justify-content: flex-end; row-gap: 0; }
  :global(html[data-details]:not([data-room~="ge1700"])) .ownedcell :global(.sep) { display: none; }
  .dhead { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem 1rem; margin-bottom: .6rem; }
  .refs { display: inline-flex; gap: .8rem; font-size: .82rem; color: var(--platinum-dim); }
  .refs b { color: var(--platinum); font-family: var(--face-mark); font-size: 1rem; }
  .farm { margin: 0 0 .7rem; display: flex; flex-wrap: wrap; align-items: baseline; gap: .1rem .4rem; }
  .farm .register { font-size: 11px; color: var(--gold-dim); margin-right: .3rem; }
  .era-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: .3rem 1rem; margin-top: var(--step); }
  .era-head h2 { margin: 0; }
  .era-head > :global(.helpmark) { margin-left: auto; align-self: center; }
  .eras { display: grid; grid-template-columns: repeat(auto-fit, minmax(9.5rem, 1fr)); gap: .5rem; padding: .7rem 0 0; }
  /* Six eras: one row, or three by two, never five and a stray. */
  :global(html[data-room~="lt1100"]) .eras { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .era-cell { position: relative; display: grid; }
  .era { display: grid; align-content: start; text-align: left; gap: .15rem; padding: .6rem .9rem .7rem; font-family: var(--face-text); font-weight: 400; letter-spacing: 0; text-transform: none; clip-path: var(--cut); background: var(--plate); box-shadow: inset 3px 0 0 var(--tint, var(--rule-control)); }
  .era strong { display: inline-flex; align-items: center; gap: .45rem; font-family: var(--face-mark); font-size: 1.15rem; letter-spacing: .01em; color: var(--platinum); }
  .era:hover:not(:disabled) { background: var(--raised); }
  /* Each era's name in its relic's colour, so the row reads as the eras at a glance. */
  .era .en { color: var(--tint, var(--platinum)); }
  /* Picked: raised, with a platinum edge (gold would read as Axi). */
  .era.on { border-color: var(--select); background: var(--raised); box-shadow: inset 3px 0 0 var(--tint, var(--select)), inset 0 0 0 1px color-mix(in srgb, var(--select) 70%, transparent), 0 2px 0 rgb(0 0 0 / 50%); }
  .era.on strong { text-shadow: 0 0 1px currentColor; }
  /* The keyboard's focus: a 2 px ring of its own, drawn inside the cut corner (the clip cuts anything
     outside), after the chosen look so it shows on the chosen tile too and never reads as "chosen". */
  .era:focus-visible { outline: 2px solid var(--select); outline-offset: -5px; }
  .counts .om { display: inline-flex; align-items: center; gap: .25rem; }
  /* One fact a line: the era's own fissures, then the Omnia ones. */
  .counts { display: grid; }
  .counts .sp { display: inline-flex; align-items: center; gap: .25rem; }
  /* An era's live fissures, on hover: which missions, which are Steel Path or storms, how long they're open. */
  .fz {
    position: absolute; z-index: 30; top: calc(100% + 6px); left: 0; width: max-content; min-width: 100%; max-width: 34rem; pointer-events: none;
    display: none; gap: .3rem; padding: .7rem .8rem .6rem; font-size: .8rem;
    background: linear-gradient(180deg, var(--raised), var(--plate)); border: 1px solid var(--rule-bright);
    box-shadow: 0 1.2rem 3rem rgb(0 0 0 / 60%), inset 0 2px 0 var(--tint, var(--gold-dim));
  }
  /* Keyboard focus shows it too, but not the focus a click leaves behind. */
  .era-cell:hover .fz, .era-cell:has(.era:focus-visible) .fz { display: grid; animation: pop .12s ease-out; }
  .era-cell:nth-last-child(-n + 2) .fz { left: auto; right: 0; }
  @keyframes pop { from { opacity: 0; transform: translateY(3px); } }
  .fz .register { font-size: 11px; margin-bottom: .15rem; }
  .fz-row { display: grid; grid-template-columns: 7.5rem 1fr auto 3.4rem; align-items: center; gap: .7rem; padding-top: .3rem; border-top: 1px solid var(--rule); }
  .fz-type { color: var(--platinum); display: inline-flex; align-items: center; gap: .3rem; }
  .fz-node { color: var(--platinum-dim); white-space: nowrap; }
  .fz-kind { display: inline-flex; gap: .3rem; }
  .fz-kind .tag { margin: 0; }
  .fz-t { text-align: right; font-family: var(--face-figures); font-size: 11px; color: var(--platinum-deep); white-space: nowrap; }
  .rewards { border-collapse: collapse; margin-bottom: 0.6rem; min-width: 34rem; font-variant-numeric: tabular-nums; }
  .rewards td { padding: 0.25rem 1rem 0.25rem 0; border: 0; border-top: 1px solid var(--rule); }
  .rewards tbody tr:first-child td { border-top: 0; }
  .rn { display: flex; align-items: center; white-space: nowrap; }
  .rn-name { display: inline-flex; align-items: center; gap: .5rem; }
  .rewards tr.found td { background: color-mix(in srgb, var(--gold) 12%, transparent); }
  .rewards tr.need .rn-name { color: var(--gold); font-weight: 600; }
  .rewards tr.done .rn-name span { color: var(--platinum-deep); }
  .rn .tag { margin-left: .5rem; vertical-align: 0; }
  .mastered { margin-left: .6rem; font-size: 11px; color: var(--platinum-deep); }
  .rar { font-size: 0.75rem; }
  .rar-Rare { color: var(--rarity-rare); }
  .rar-Uncommon { color: var(--rarity-uncommon); }
  .rar-Common { color: var(--rarity-common); }
  .right { text-align: right; }
  .unknown { position: relative; margin-top: var(--step); padding: 1rem 2.6rem 1rem 1.2rem; border: 1px solid var(--rule); background: var(--well); box-shadow: inset 3px 0 0 var(--gold-dim); display: grid; gap: .45rem; }
  .unknown .register { color: var(--gold); }
  .unknown p { margin: 0; }
  .unknown .names { color: var(--platinum-dim, var(--platinum)); line-height: 1.7; }
  .detail-foot { display: flex; flex-wrap: wrap; align-items: baseline; gap: .4rem 1.4rem; }
  .detail-foot p { margin: 0; flex: 1 1 30rem; }
  .unk { color: var(--platinum); }
  .rewards th { font-family: var(--face-register); font-weight: 500; font-size: .72rem; letter-spacing: .14em; text-transform: uppercase; color: var(--platinum-deep); padding: 0 .8rem .3rem 0; text-align: left; }
  .rewards th.right { text-align: right; }
  .r-chance { color: var(--platinum); }
  .gain { display: inline-flex; align-items: center; white-space: nowrap; color: var(--platinum-dim); }
  .gain.big { color: var(--gold); }
  .pct { margin-left: .45rem; font-size: .72rem; color: var(--platinum-deep); }
  .rw { display: grid; grid-template-columns: repeat(6, 30px); gap: .35rem; }
  /* A reward as the game's reward screen draws it: a small square card, its rarity in the frame
     and a bar along the bottom (not a round ring: round is a part chip, "enough in hand"). */
  .rwc { --rar: var(--rule-bright); position: relative; width: 30px; height: 30px; display: inline-flex; }
  /* The frame and the bar are borders: inset shadows on six squares a card cost more to draw than
     the rest of the card, on every scrolled frame. */
  .rwc-pic {
    width: 100%; height: 100%; display: inline-flex; align-items: center; justify-content: center; overflow: hidden;
    background: linear-gradient(180deg, var(--raised), var(--well));
    border: 1px solid color-mix(in srgb, var(--rar) 45%, transparent); border-bottom: 3px solid var(--rar);
  }
  .rwc img { width: 84%; height: 84%; object-fit: contain; }
  .rwc.rar-Common { --rar: var(--rarity-common); }
  .rwc.rar-Uncommon { --rar: var(--rarity-uncommon); }
  .rwc.rar-Rare { --rar: var(--rarity-rare); }
  /* Rarity by shape as well as by colour: a gold diamond on top of a rare, a silver dot on an uncommon. */
  .rwc.rar-Rare::before, .rwc.rar-Uncommon::before { content: ""; position: absolute; top: -3px; left: 50%; z-index: 1; }
  .rwc.rar-Rare::before { width: 7px; height: 7px; margin-left: -3.5px; background: var(--rarity-rare); transform: rotate(45deg); box-shadow: 0 0 0 1.5px var(--plate); }
  .rwc.rar-Uncommon::before { width: 5px; height: 5px; margin-left: -2.5px; border-radius: 50%; background: var(--rarity-uncommon); box-shadow: 0 0 0 1.5px var(--plate); }
  .rwc.done img { opacity: .45; }
  /* A part you still need: a gold disc at the bottom corner (the diamond on top is the rare reward). */
  .rwc i { position: absolute; right: -3px; bottom: -3px; width: 9px; height: 9px; border-radius: 50%; background: var(--gold); box-shadow: 0 0 0 2px var(--plate); }
  /* The parts a card names, each with its chance at the right; a long name wraps, since its last words tell it apart. */
  .pg { display: grid; gap: .2rem; min-width: 0; font-size: .82rem; }
  .pg-head { display: flex; justify-content: space-between; gap: .6rem; font-size: 11px; }
  .pl { display: flex; align-items: baseline; justify-content: space-between; gap: .6rem; min-width: 0; line-height: 1.25; }
  .pl-n { min-width: 0; color: var(--platinum); }
  .pl-n.need { padding-left: calc(.4rem + 6px); text-indent: calc(-.4rem - 6px); }
  .pl-n.need::before { content: ""; display: inline-block; width: 6px; height: 6px; margin-right: .4rem; border-radius: 50%; background: var(--gold); vertical-align: .12em; }
  .pl-c { flex: none; white-space: nowrap; }
  .pl-c b, .ch { font-variant-numeric: tabular-nums; font-weight: 600; color: var(--platinum); }
  .pl .ref { margin-right: .4rem; font-size: .74rem; color: var(--platinum-dim); }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .pl.any { padding-top: .2rem; border-top: 1px solid var(--rule); }
  .pl.any .pl-n { color: var(--platinum-dim); }
  /* A search none of the relics held can meet: the ones that do, part by part. */
  .unheld { margin-top: var(--step); padding: 1rem 1.2rem; border: 1px solid var(--rule); background: var(--well); display: grid; gap: .9rem; font-size: .88rem; }
  .unheld > .link { justify-self: start; }
  .uh-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .3rem 1rem; }
  .uh-head h2 { margin-right: auto; }
  .uh-head h2 { margin-block: 0; }
  .uh h3, .uh p { margin: 0; }
  .uh { display: grid; gap: .45rem; padding-top: .8rem; border-top: 1px solid var(--rule); }
  .uh h3 { font-size: 1rem; }
  .uh-row, .uh-gone { display: flex; flex-wrap: wrap; align-items: center; gap: .3rem .9rem; }
  .uh-row .farm { margin: 0; flex: 1 1 100%; }
  .rel { display: inline-flex; align-items: center; gap: .35rem; white-space: nowrap; }
  .ev { display: flex; gap: 1.1rem; }
  .ev > span { display: grid; gap: .15rem; }
  .ev .register { font-size: 11px; }
  .guessed { margin: 0; }
  .grow { flex: 1; }
  /* Details off: each era a compact tile, its name and what's open (counts and missions on hover). */
  :global(html:not([data-details])) .era { padding: .45rem .75rem .5rem; }
  :global(html:not([data-details])) .era > span:not(.counts) { display: none; }
  :global(html:not([data-details])) .era .counts > :not(:first-child) { display: none; }
  :global(html:not([data-details])) .era-head > .dim { display: none; }
  :global(html:not([data-details])) .eras { grid-template-columns: repeat(auto-fit, minmax(7.5rem, 1fr)); }
</style>
