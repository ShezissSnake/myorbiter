<script lang="ts">
  import { DAILY_PRICE, dailyPriceTitle } from "../core/dailyPrice";
  import HelpMark from "../ui/HelpMark.svelte";
  import { links, openUrl } from "../links.svelte";
  import Opening from "../ui/Opening.svelte";
  import Count from "../ui/Count.svelte";
  import PTick from "../ui/PTick.svelte";
  import Tabs from "../ui/Tabs.svelte";
  import { kindIcon } from "../ui/GameIcon.svelte";
  import type { Model } from "../core/model";
  import { almostComplete, SAVE_SOURCE_LABEL, setPartsAway, saveForSets, type SetRow, type SetSave } from "../core/views";
  import { allSetSaves, type SellChoices } from "../core/spares";
  import { buildsWhat, masteredSetTitle } from "../core/keptWords";
  import { finishEase } from "../core/wishlist";
  import { drops } from "../drops.svelte";
  import { allSetRows } from "../core/spares";
  import { ducatsWin } from "../core/bulk";
  import type { DucatOptions } from "../core/advice";
  import Browse from "../ui/Browse.svelte";
  import ItemCard from "../ui/ItemCard.svelte";
  import PartChip from "../ui/PartChip.svelte";
  import { collectionItem } from "../core/collection";
  import { details } from "../details.svelte";
  import { mkt } from "../marketStore.svelte";
  import { nextStep } from "../nextStep.svelte";
  import { SEE_ABOVE } from "../core/emptyWhy";
  import P from "../ui/P.svelte";
  import Named from "../ui/Named.svelte";
  import Thumb from "../ui/Thumb.svelte";
  import Avail from "../ui/Avail.svelte";
  import Chip from "../ui/Chip.svelte";
  import Seg from "../ui/Seg.svelte";
  import Stat from "../ui/Stat.svelte";
  import PageHead from "../ui/PageHead.svelte";
  import { matches, matchesNames, soldPerDay, type Column } from "../ui/table";
  import ListButton from "../ui/ListButton.svelte";
  import { marketUrl } from "../backend";
  import { info } from "../hover.svelte";
  import Showcase, { type Exhibit } from "../ui/Showcase.svelte";
  import { pickShowcase } from "../core/showcase";
  import { whileShown } from "../pane.svelte";
  import { typed } from "../typed.svelte";
  import Kind from "../ui/Kind.svelte";

  let { model, advice, sell }: { model: Model; advice: DucatOptions; sell: SellChoices } = $props();
  /** Why there are no sets to show, and the one step (core/emptyWhy.ts); null once an inventory was read. */
  const why = $derived(nextStep.why("sets", model));

  let mode = $state<"sell" | "close" | "save">("sell");
  let query = $state("");
  /** What the list is filtered on: the box, a moment later while you type (typed.svelte.ts). */
  const q = $derived.by(typed(() => query));
  let keepOne = $state(true);
  let sort = $state({ key: "value", desc: true });
  // Each view opens on its own useful order (the sell view's sort key isn't a column in the other).
  $effect(() => {
    sort = mode === "sell" ? { key: "value", desc: true } : mode === "save" ? { key: "cracks", desc: false } : { key: "gain", desc: true };
  });

  // Prime sets, and the others warframe.market trades whole (Mandonel, Lato Vandal…), once its item list is in.
  const all = $derived.by(whileShown("sets", () => allSetRows(model, mkt.index.byId.size ? mkt.index : null)));
  /** Worth more to you as ducats than sold: why, or null. */
  const forDucats = (r: SetRow) => (r.prime ? ducatsWin(r.setPrice, r.ducats, advice) : null);
  const sellableOf = (r: SetRow) => (keepOne ? r.sellable : r.completeSets);
  // Sets your loose parts wait for (Sell spares): worth more whole, every missing part still to be had.
  const saveOn = $derived(saveForSets(sell, advice.platPerDucat, drops.recent));
  const saves = $derived.by(whileShown("sets", () => saveOn ? allSetSaves(model, mkt.index.byId.size ? mkt.index : null, saveOn) : new Map<string, SetSave>()));
  // A row can outlive its save for a moment while the view changes: an empty one stands in.
  const NO_SAVE: SetSave = { set: "", unique: "", setPrice: 0, partsPrice: 0, held: [], missing: [], prime: true };
  const saveOf = (r: SetRow): SetSave => saves.get(r.unique) ?? NO_SAVE;
  const leftOf = (r: SetRow) => saveOf(r).missing.reduce((n, x) => n + x.count, 0);
  const heldOf = (r: SetRow) => saveOf(r).held.reduce((n, x) => n + x.count, 0);
  const premium = (r: SetRow) => Math.round(saveOf(r).setPrice - saveOf(r).partsPrice);
  // How easy each is to finish from relics: the odds your relics give every missing part, and about how many cracks it takes.
  const eases = $derived(mode === "save" ? new Map([...saves].map(([u, s]) => [u, finishEase(model, s.missing)])) : new Map<string, ReturnType<typeof finishEase>>());
  const easeOf = (r: SetRow) => eases.get(r.unique) ?? { odds: 0, cracks: null };
  /** Buying the parts still missing instead of farming them, at their daily price. */
  const buyRest = (r: SetRow) => {
    let n = 0;
    for (const x of saveOf(r).missing) {
      const p = model.price(x.name);
      if (p == null) return null;
      n += p * x.count;
    }
    return Math.round(n);
  };
  const rows = $derived(
    all.filter((r) =>
      mode === "sell" ? sellableOf(r) > 0 && matches(q, r.name) : mode === "save" ? saves.has(r.unique) && matchesNames(q, [r.name, ...saveOf(r).missing.map((x) => x.name)]) : almostComplete(r) && matches(q, r.name),
    ),
  );
  /**
   * Complete sets held back by "Keep one to build" (shown, or not shown because that was the only one),
   * counting copies like Sets to sell beside it: two Vasto Prime sets kept for Akvasto Prime are two.
   */
  const keptBack = $derived(keepOne ? all.reduce((n, r) => n + (r.keptForBuild && matches(q, r.name) ? r.completeSets - r.sellable : 0), 0) : 0);
  const totalPlat = $derived(rows.reduce((n, r) => n + (mode === "sell" ? sellableOf(r) * (r.setPrice ?? 0) : 0), 0));
  const totalSets = $derived(rows.reduce((n, r) => n + sellableOf(r), 0));
  /** Sets to sell counts copies; the list has one card per set. */
  const countWords = (n: number) => (mode === "sell" && totalSets !== n ? `${totalSets.toLocaleString("en")} ${totalSets === 1 ? "copy" : "copies"} · ${n.toLocaleString("en")} ${n === 1 ? "set" : "sets"}` : `${n.toLocaleString("en")} ${n === 1 ? "set" : "sets"}`);
  const BUILD_ONLY = "A part of it is built or in the foundry: the missing parts finish it to build, not a set to sell";
  const missingCost = (r: SetRow) => (r.missing.every((m) => m.price != null) ? r.missing.reduce((n, m) => n + (m.price as number) * m.count, 0) : null);
  /**
   * Buy the missing parts and sell a full set, against selling the parts you have loose. None for a
   * set to build that counts a part built or in the foundry: that one can't be sold whole.
   */
  const completeGain = (r: SetRow) => {
    const cost = missingCost(r);
    if (cost == null || r.setPrice == null || r.countsBuilt) return null;
    let loose = 0;
    for (const p of r.parts) {
      const have = Math.min(p.required, Math.max(0, p.owned - r.completeSets * p.required));
      if (!have) continue;
      const price = model.price(p.name);
      if (price == null) return null;
      loose += have * price;
    }
    return Math.round(r.setPrice - cost - loose);
  };

  /** The set's price over its parts sold one by one. */
  const moreAsSet = (r: SetRow) => (r.setPrice == null || r.partsPrice == null ? null : Math.round(r.setPrice - r.partsPrice));
  /** How many times faster the set sells than its slowest part (selling the parts waits on that one). */
  const faster = (r: SetRow) => {
    if (!r.tradesPerDay) return null;
    const slowest = Math.min(...r.parts.map((p) => (model.tradesPerDay(p.name) ?? 0) / p.required));
    return slowest > 0 ? Math.round((r.tradesPerDay / slowest) * 10) / 10 : null;
  };
  // The showcase: the five sets you can sell worth most (sets × set price, the Total column), whatever
  // the view below; with none to sell, the dearest complete sets you're keeping.
  const shelf = $derived(pickShowcase(all, { spare: (r) => (r.setPrice == null ? null : sellableOf(r) * r.setPrice), held: (r) => (r.completeSets > 0 ? r.setPrice : null), name: (r) => r.name, key: (r) => r.unique }));
  const exhibits = $derived(
    shelf.items.map(({ row: r, value }): Exhibit => {
      const n = shelf.mode === "spares" ? sellableOf(r) : r.completeSets;
      return {
        key: r.unique,
        name: r.name,
        sub: `×${n} ${shelf.mode === "spares" ? "to sell" : "kept"} · ${r.category}`,
        value: Math.round(value),
        title: shelf.mode === "spares" ? `${r.name} Set: ${n} to sell at ${r.setPrice}p, ${Math.round(value).toLocaleString("en")}p in all. Click for the set` : `${r.name} Set: ${r.setPrice}p a set, ${n} complete, kept to build. Click for the set`,
        open: () => details.open(r.unique),
        image: model.catalogByUnique.get(r.unique)?.imageName ?? model.imageOf(r.name),
        look: "art",
        fallback: kindIcon(r.category, r.name) ?? "foundry",
      };
    }),
  );
  const worthFinishing = $derived(mode === "close" ? rows.filter((r) => (completeGain(r) ?? 0) > 0).length : 0);

  const sellCols: Column<SetRow>[] = $derived([
    { key: "name", label: "Set", value: (r) => r.name, defaultDesc: false, cell: nameCell },
    { key: "category", minor: true, label: "Type", value: (r) => r.category, muted: true, defaultDesc: false, cell: kindCell },
    { key: "sellable", label: "Sellable", value: (r) => sellableOf(r), align: "right", cell: sellCell, title: "Complete sets you can sell" },
    { key: "setPrice", label: "Set price", value: (r) => r.setPrice, align: "right", cell: setPriceCell },
    { key: "value", label: "Total", value: (r) => (r.setPrice == null ? null : r.setPrice * sellableOf(r)), align: "right", cell: totalCell },
    { key: "partsPrice", minor: true, label: "As parts", value: (r) => r.partsPrice, align: "right", cell: partsCell, title: "Selling the parts one by one" },
    { key: "more", label: "More as set", value: moreAsSet, align: "right", cell: moreCell, title: "One set's daily price, less what its parts come to one by one" },
    { key: "faster", minor: true, label: "Sells faster", value: faster, align: "right", cell: fasterCell, title: "How many times as often the set sells as its slowest part: selling the parts waits on that one. ×<0.1: less than a tenth as often" },
    { key: "ducats", label: "Ducats", value: (r) => r.ducats, align: "right", cell: ducatCell },
    { key: "trades", minor: true, label: "Sold/day", value: (r) => soldPerDay(r.tradesPerDay), sortValue: (r) => (r.tradesPerDay == null ? null : Math.round(r.tradesPerDay * 10) / 10), align: "right", muted: true, title: "How many of this set warframe.market completes per day: <0.1 less than once in ten days" },
    { key: "vault", label: "Vault", value: (r) => (r.availability === "vaulted" ? 2 : r.availability === "resurgence" ? 1 : 0), cell: vaultCell, align: "center" },
    { key: "list", label: "", value: () => null, cell: listCell, sortable: false, align: "right" },
  ]);

  const closeCols: Column<SetRow>[] = [
    { key: "name", label: "Set", value: (r) => r.name, defaultDesc: false, cell: nameCell },
    { key: "missingN", label: "Missing", value: setPartsAway, align: "right", defaultDesc: false },
    { key: "missingParts", label: "Parts to get", value: (r) => r.missing.map((m) => (m.count > 1 ? `${m.count}× ` : "") + m.name.replace(r.name + " ", "")).join(", "), cell: missingCell },
    { key: "cost", label: "Buy them", value: missingCost, align: "right", cell: costCell, defaultDesc: false },
    { key: "setPrice", label: "Set price", value: (r) => r.setPrice, align: "right", cell: setPriceCell },
    { key: "gain", label: "Finish & sell", value: completeGain, align: "right", cell: gainCell, title: "Set price, minus buying the missing parts, minus what the parts you have would sell for loose. Positive: completing the set and selling it earns more." },
    { key: "vault", label: "Vault", value: (r) => (r.availability === "vaulted" ? 2 : r.availability === "resurgence" ? 1 : 0), cell: vaultCell, align: "center" },
  ];

  const saveCols: Column<SetRow>[] = [
    { key: "name", label: "Set", value: (r) => r.name, defaultDesc: false, cell: nameCell },
    { key: "held", label: "Saved", value: heldOf, align: "right", title: "Parts you hold toward the set, waiting instead of being sold" },
    { key: "left", label: "To get", value: leftOf, align: "right", defaultDesc: false, title: "Parts still missing" },
    { key: "cracks", label: "Cracks", value: (r) => easeOf(r).cracks, align: "right", cell: cracksCell, defaultDesc: false, title: "About how many relic cracks finish it: each missing part at the best chance you can crack for it (your best copy, an intact relic that still drops, or one Varzia sells). Blank: a part comes from no relic you can crack" },
    { key: "odds", minor: true, label: "Your relics", value: (r) => easeOf(r).odds, align: "right", cell: oddsCell, title: "The chance the relics you hold finish it, cracking each copy once" },
    { key: "missingParts", label: "Still to get, and from", value: (r) => saveOf(r).missing.map((x) => x.name).join(", "), cell: toGetCell },
    { key: "setPrice", label: "Set price", value: (r) => saveOf(r).setPrice, align: "right", cell: setPriceCell },
    { key: "partsPrice", minor: true, label: "As parts", value: (r) => saveOf(r).partsPrice, align: "right", cell: savePartsCell, title: "Selling the parts one by one (or selling one for ducats, at your ducat rate, where that's worth more)" },
    { key: "premium", label: "More as a set", value: premium, align: "right", cell: premiumCell, title: "The set's daily price, less what its parts come to one by one" },
    { key: "buy", minor: true, label: "Or buy them", value: buyRest, align: "right", cell: buyCell, title: "What the missing parts cost on warframe.market, if you'd rather buy than farm them" },
  ];
  const FROM_SHORT: Record<SetSave["missing"][number]["from"], string> = { relic: "your relic", farmable: "relics", vendor: "a trader", resurgence: "Varzia", dropped: "you get it" };
  const savedPremium = $derived(rows.reduce((n, r) => n + (mode === "save" ? premium(r) : 0), 0));
</script>

{#snippet kindCell(r: SetRow)}<Kind kind={r.category} />{/snippet}
{#snippet nameCell(r: SetRow)}
  <Named file={model.imageOf(r.name)} name={r.name}>
    {#if r.mastered}<span class="tag good">✓ mastered</span>{:else if r.ownedBuilt}<span class="tag" title={r.inFoundry ? "It's still in your Foundry: not claimed yet" : "You own it built, not mastered yet"}>{r.inFoundry ? "in Foundry" : "owned"}</span>{/if}
  </Named>
{/snippet}
{#snippet sellCell(r: SetRow)}
  <strong>{sellableOf(r)}</strong>{#if r.keptForBuild && keepOne}<span class="keep" title="Complete sets kept back to build: you haven't built or mastered it, or a weapon made from it (Akvasto Prime takes two Vasto Primes) needs it">+{r.completeSets - r.sellable} kept</span>{/if}
{/snippet}
{#snippet setPriceCell(r: SetRow)}<P v={r.setPrice} />{/snippet}
{#snippet totalCell(r: SetRow)}<P v={r.setPrice == null ? null : r.setPrice * sellableOf(r)} />{/snippet}
{#snippet partsCell(r: SetRow)}<P v={r.partsPrice} dim />{/snippet}
{#snippet ducatCell(r: SetRow)}{#if r.prime}<P v={r.ducats} d dim />{/if}{/snippet}
{#snippet costCell(r: SetRow)}<P v={missingCost(r)} />{/snippet}
{#snippet gainCell(r: SetRow)}{@const g = completeGain(r)}{#if g != null}<span class:pos={g > 0} class:neg={g <= 0}>{g > 0 ? "+" : ""}{g}p</span>{:else if r.countsBuilt}<span class="dim small" title={BUILD_ONLY}>to build</span>{/if}{/snippet}
{#snippet listCell(r: SetRow)}<ListButton {model} name="{r.name} Set" req={{ quantity: sellableOf(r) }} />{/snippet}
{#snippet missingCell(r: SetRow)}
  <span class="miss">{#each r.missing as m, i (m.name)}<span class="mp" use:info={m.name}>{m.count > 1 ? `${m.count}× ` : ""}{m.name.replace(r.name + " ", "")}</span>{#if i < r.missing.length - 1}<span class="sep">,</span>{/if}{/each}</span>
{/snippet}
{#snippet toGetCell(r: SetRow)}
  <span class="miss">{#each saveOf(r).missing as x, i (x.name)}<span class="mp" use:info={x.name} title="From {SAVE_SOURCE_LABEL[x.from]}{x.got ? ` · ${x.got} in the last 30 days` : ``}">{x.count > 1 ? `${x.count}× ` : ""}{x.name.replace(r.name + " ", "")}</span> <span class="from from-{x.from}">{FROM_SHORT[x.from]}{#if x.got}<span title="Copies that turned up in your inventory in the last 30 days, trades left out"> · got {x.got}</span>{/if}</span>{#if i < saveOf(r).missing.length - 1}<span class="sep">,</span>{/if}{/each}</span>
{/snippet}
{#snippet moreCell(r: SetRow)}{@const g = moreAsSet(r)}{#if g != null}<span class:pos={g > 0} class:neg={g <= 0}>{g > 0 ? "+" : ""}{g}p</span>{/if}{/snippet}
{#snippet fasterCell(r: SetRow)}{@const f = faster(r)}{#if f != null}<span class="dim">×{f === 0 ? "<0.1" : f}</span>{/if}{/snippet}
{#snippet savePartsCell(r: SetRow)}<P v={Math.round(saveOf(r).partsPrice)} dim />{/snippet}
{#snippet cracksCell(r: SetRow)}{@const c = easeOf(r).cracks}{#if c != null}<span class:easy={c <= 15}>≈{c}</span>{:else}<span class="dim">–</span>{/if}{/snippet}
{#snippet oddsCell(r: SetRow)}{@const o = easeOf(r).odds}<span class:dim={o < 0.05}>{Math.round(o * 100)}%</span>{/snippet}
{#snippet buyCell(r: SetRow)}<P v={buyRest(r)} dim />{/snippet}
{#snippet premiumCell(r: SetRow)}<span class="pos">+{premium(r)}p</span>{/snippet}
{#snippet vaultCell(r: SetRow)}{#if r.availability === "vaulted" || r.availability === "resurgence"}<Avail v={r.availability} />{/if}{/snippet}

{#snippet card(r: SetRow, open: () => void)}
  {@const item = model.catalogByUnique.get(r.unique)}
  <!-- The set's pieces: tradable prime parts, or for other sets the blueprint and parts (not resources). -->
  {@const parts = item ? collectionItem(model, item).parts.filter((p) => (r.prime ? p.tradable : !p.resource)) : []}
  <ItemCard hover="{r.name} Set" title="{r.name} Set" sub={r.category} fallback={kindIcon(r.category, r.name)} image={item?.imageName ?? model.imageOf(r.name)} owned={mode === "sell" ? sellableOf(r) > 0 : false} ownedNote={`${sellableOf(r)} complete set${sellableOf(r) === 1 ? "" : "s"} to sell`} markPrime onopen={open}>
    <div class="chips">{#each parts as p, i (i)}<PartChip part={p} size={32} />{/each}</div>
    {#if mode === "save"}
      <dl class="kv">
        <dt class="register">Saved</dt><dd>{saveOf(r).held.map((x) => `${x.count > 1 ? `${x.count}× ` : ""}${x.name.replace(r.name + " ", "")}`).join(", ")}</dd>
        <dt class="register">To get</dt><dd>{@render toGetCell(r)}</dd>
        <dt class="register" title="About how many relic cracks finish it, and the chance the relics you hold do">Ease</dt><dd>{#if easeOf(r).cracks != null}<span class:easy={(easeOf(r).cracks ?? 99) <= 15}>≈{easeOf(r).cracks} cracks</span>{:else}<span class="dim">not from relics</span>{/if} <span class="dim small">· your relics {Math.round(easeOf(r).odds * 100)}%</span></dd>
        <dt class="register" title="The set's daily price, less what its parts come to one by one">More</dt><dd><span class="gain pos">+{premium(r)}p</span> <span class="dim small">as a set</span></dd>
      </dl>
    {:else if mode === "sell"}
      <div class="line sp" title={dailyPriceTitle(model, `${r.name} Set`)}><span class="pbig"><P v={r.setPrice} big /></span><span class="dim small">a set</span></div>
      <div class="line"><b class="mark n">×{sellableOf(r)}</b><span class="dim small">to sell{#if r.keptForBuild && keepOne} · {r.completeSets - r.sellable} kept to build{#if r.keptFor && r.keptFor !== r.name} {buildsWhat({ parentName: r.name, keptFor: r.keptFor, parentMastered: r.mastered, parentOwned: r.ownedBuilt })}{/if}{/if}</span></div>
    {:else}
      {@const g = completeGain(r)}
      <dl class="kv">
        <dt class="register">Buy</dt><dd>{@render missingCell(r)}</dd>
        <dt class="register">Cost</dt><dd><P v={missingCost(r)} /></dd>
        <dt class="register" title="Finish & sell: the set price, minus buying the missing parts, minus what the parts you have would sell for loose">Gain</dt><dd>{#if g != null}<span class="gain" class:pos={g > 0} class:neg={g <= 0}>{g > 0 ? "+" : ""}{g}p</span>{:else if r.countsBuilt}<span class="dim small" title={BUILD_ONLY}>to build</span>{:else}<span class="dim">–</span>{/if}</dd>
      </dl>
    {/if}
    {#snippet foot()}
      {#if r.mastered}<span class="tag good" title={masteredSetTitle(r, keepOne)}>✓ Mastered</span>{:else if r.ownedBuilt}<span class="tag mastery" title={r.inFoundry ? "It's still in your Foundry: not claimed yet" : "You have it built: not mastered yet"}>{r.inFoundry ? "In your Foundry" : "Owned"}</span>{/if}
      {#if r.availability === "vaulted" || r.availability === "resurgence"}<Avail v={r.availability} />{/if}
      {#if forDucats(r)}<span class="tag ok" title="{forDucats(r)}: MyOrbiter won't put it on sale">for ducats</span>{/if}
      <span class="grow"></span>
      {#if r.prime}<P v={r.ducats} d dim />{/if}
      {#if mode !== "sell"}<P v={r.setPrice} />{/if}
      {#if mode === "sell"}<ListButton {model} labelled name="{r.name} Set" req={{ quantity: sellableOf(r) }} />{/if}
    {/snippet}
  </ItemCard>
{/snippet}

{#snippet detail(r: SetRow)}
  <div class="parts">
    {#each r.parts as p (p.name)}
      <div class="set-part" class:short={p.owned - r.completeSets * p.required < p.required}>
        <span class="set-pn" use:info={p.name}><Thumb file={model.imageOf(p.name)} size={22} /> {p.name}</span><span class="dim">{p.owned}{p.required > 1 ? ` / ${p.required} per set` : ""}</span>
      </div>
    {/each}
  </div>
  <div class="actions">
    <button class="link" aria-busy={links.isOpening(marketUrl(`${r.name} Set`))} onclick={() => openUrl(marketUrl(`${r.name} Set`))}><Opening url={marketUrl(`${r.name} Set`)}>warframe.market ↗</Opening></button>
  </div>
{/snippet}

<div class="page"><div class="page-inner">
  <PageHead help={{ band: "sets.band", hero: "sets.showcase" }} title="Sets" brief="Sets to sell, almost done, or saving up." blurb="Complete sets to sell (prime, and the others warframe.market trades whole), the ones almost done, and the ones your loose parts wait for.">
    {#snippet hero()}
      <Showcase items={exhibits} caption={shelf.mode === "held" ? "Nothing to sell: your dearest complete sets" : "Your most valuable sets to sell"} note={shelf.mode === "held" ? "Kept to build · click one for the set" : "Sets to sell × set price · click one for the set"} empty="No complete sets yet: a set goes on display here once you hold every part of it." {why} />
    {/snippet}
    {#snippet band()}
      {#if mode === "save"}
      <Stat label="Sets saved for" note={saveOn ? "Their loose parts wait instead of being sold" : "Off on Sell spares"}><Count value={rows.length} /></Stat>
      <Stat label="More as sets" tone={savedPremium ? "gold" : "dim"} note="Over selling those parts one by one"><PTick v={savedPremium} /></Stat>
    {:else if mode === "sell"}
      <Stat label="Sets to sell" note={!keepOne ? "Every complete set, none kept back" : keptBack ? `${keptBack} more kept back to build` : "Nothing kept back to build"}><Count value={totalSets} /></Stat>
      <Stat label="At set price" note="warframe.market daily price" title={`Each set at its daily price. ${DAILY_PRICE}`}><PTick v={totalPlat} /></Stat>
    {:else}
      <Stat label="Sets 1–2 parts away" note="Missing one or two parts"><Count value={rows.length} /></Stat>
      <Stat label="Worth finishing" tone={worthFinishing ? "gold" : "dim"} note="Earn more as a set than sold loose"><Count value={worthFinishing} /></Stat>
    {/if}
    {/snippet}
  </PageHead>

  <!-- The page's modes as tabs (they change the whole page), the filters under them. -->
  <div class="modes"><Tabs bind:value={mode} label="Sets view" options={[{ v: "sell", label: "Sets you can sell", title: "Complete sets in your inventory, with each one's daily price" }, { v: "close", label: "Almost complete", title: "Sets one or two parts short: what the missing parts cost, and what finishing and selling gains" }, { v: "save", label: "Saving up", title: "Sets your loose parts wait for instead of being sold one by one: worth more whole, and you can still get every missing part" }]} /></div>
  {#snippet filters()}
  {#if mode === "sell"}
    <Chip bind:on={keepOne} label="Keep one to build" title="Hold back the sets still to build: one of anything you have neither built nor mastered, and as many as an unbuilt weapon made from it takes (Akvasto Prime takes two Vasto Primes)" />
  {/if}
  <input type="search" aria-label="Filter sets by name" title="Shows only what matches what you type" placeholder="Filter sets…" bind:value={query} />
  <HelpMark part="sets.filters" />
  {/snippet}

  <Browse {filters}
    id="sets"
    heading={mode === "sell" ? "Sets you can sell" : mode === "save" ? "Sets you are saving up for" : "Sets almost complete"}
    {rows}
    columns={mode === "sell" ? sellCols : mode === "save" ? saveCols : closeCols}
    key={(r) => r.unique}
    bind:sort
    {detail}
    {card}
    title={(r) => `${r.name} Set`}
    onopen={(r) => details.open(r.unique)}
    min="21rem"
    count={countWords}
    clear={query.trim() ? () => (query = "") : null}
    empty={why && (mode !== "save" || saveOn) ? SEE_ABOVE : mode === "sell" ? "No complete sets to sell right now." : mode === "save" ? (saveOn ? "No loose parts are waiting for a set." : "Saving parts for sets is off (Sell spares, Save prime parts for sets).") : "No sets one or two parts away."}
  />
</div></div>

<style>
  .pos { color: var(--gold); font-weight: 600; }
  .neg { color: var(--platinum-deep); }
  .chips { display: flex; flex-wrap: wrap; gap: .4rem; }
  .line { display: flex; align-items: baseline; gap: .45rem; flex-wrap: wrap; }
  /* The set's price leads a card to sell: the number you're deciding on. */
  .sp { align-items: center; }
  .pbig { font-size: 1.6rem; line-height: 1; }
  .n { font-size: 1.1rem; color: var(--platinum-dim); }
  .grow { flex: 1; }
  .kv { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: .3rem .7rem; align-items: baseline; margin: 0; }
  .kv dt { font-size: 11px; white-space: nowrap; }
  .kv dd { margin: 0; font-size: .84rem; min-width: 0; line-height: 1.35; }
  .gain { font-family: var(--face-mark); font-size: 1rem; }
  .miss { color: var(--platinum-dim); }
  .mp { cursor: default; border-bottom: 1px dotted var(--rule-control); }
  .mp:hover { color: var(--platinum); border-bottom-color: var(--platinum-dim); }
  .sep { color: var(--platinum-deep); margin-right: .35em; }
  .from { font-size: 11px; letter-spacing: .06em; text-transform: uppercase; color: var(--platinum-deep); }
  .from-relic { color: var(--verdigris); }
  .easy { color: var(--verdigris); }
</style>
