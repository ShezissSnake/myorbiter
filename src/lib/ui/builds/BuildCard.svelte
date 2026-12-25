<script lang="ts">
  // One build: where it's from, the Arsenal's slot grid across the card (with a Kuva, Tenet or Coda
  // weapon's bonus element under it), then what it still needs: the count as Your builds has it, one
  // line adding up the mods, platinum, Endo and credits (these against what the last inventory read
  // holds), a short row for each thing to get (where from, its price, the cheapest seller's whisper),
  // and what couldn't be checked in a group of its own. Folded under them: the capacity, the Forma
  // plan and why it is in its tier; what is in hand; and what goes with it.
  // MyOrbiter's suggestion also shows its variants, the shards and Helminth in the grid, and "With it":
  // the element, companion or primer, support weapons, arcane swaps, Focus and mod sets around a
  // warframe, or a weapon's ideal riven.
  import { links, openUrl } from "../../links.svelte";
  import Opening from "../Opening.svelte";
  import type { Model } from "../../core/model";
  import { bonusElement, ELEMENT_LABEL, missing, type Build, type MissingLine, type MissingReport } from "../../core/builds";
  import type { Loadout, LoadoutPick, WeaponRiven } from "../../core/builds/suggest";
  import { basedOnLine, buildCount, buildStatus, buildTitle, capacityWords, extrasWords, heldWord, readyBuild } from "../../core/buildsPage";
  import { buildNeeds, buyable, costTip, lineName, needText, toGet } from "../../core/buildNeeds";
  import { ageLine, BASIS_WORD, emptySlots, rankCost, type Wallet, haveAllWord, helminthShow, noteShown, rivenShort, shardSlots, sourceName, tierWord, withItLines, TIER_TIP, UNSURE_TIP, type Shown, type WithItLine } from "../../core/buildsPage";
  import { familyOfTag } from "./tags";
  import { openable } from "../../core/links";
  import { info } from "../../hover.svelte";
  import { pop, reveal } from "../../motion";
  import ModGrid, { HAVE_MARK, haveWord } from "./ModGrid.svelte";
  import SellerWhisper from "./SellerWhisper.svelte";
  import P from "../P.svelte";
  import Icon from "../Icon.svelte";
  import GameIcon, { type GameIconName } from "../GameIcon.svelte";
  import Thumb from "../Thumb.svelte";
  import Segments from "../Segments.svelte";

  /** What MyOrbiter's suggestion adds to a build: why each slot, better mods to get, a loadout, the ideal riven, its variants. */
  export interface Extras {
    why?: { aura?: string; exilus?: string; stance?: string; mods: (string | null)[]; arcanes: string[] } | null;
    upgrades?: { name: string; replaces: string | null; reason: string }[];
    loadout?: Loadout | null;
    riven?: WeaponRiven | null;
    /** The suggestion's variants (Star Chart, Steel Path nuke…) and the one shown. */
    variants?: { id: string; label: string; tags: string[] }[];
    variant?: string;
    onvariant?: (id: string) => void;
  }

  let {
    model,
    shown,
    report: given = null,
    wallet = { endo: null, credits: null },
    extras = null,
    now,
    onfav,
    onedit,
    onsave,
    ondelete,
  }: {
    model: Model;
    shown: Shown;
    /** What you're missing, when the page has it already (else worked out here). */
    report?: MissingReport | null;
    /** The Endo and credits the last inventory read gave, to set the cost of ranking against. */
    wallet?: Wallet;
    extras?: Extras | null;
    now: number;
    onfav: () => void;
    /** Edit it (a saved one of yours) or a copy of it. */
    onedit: () => void;
    /** Save a copy of a build that isn't saved (a site's, MyOrbiter's). */
    onsave: (() => void) | null;
    ondelete: (() => void) | null;
  } = $props();

  const b = $derived(shown.build);
  const t = $derived(shown.tier);
  const report: MissingReport = $derived(given ?? missing(b, model, { tier: t }));
  const needs = $derived(buildNeeds(report));
  const cost = $derived(rankCost(report, wallet));
  const fig = (n: number) => n.toLocaleString("en");
  const heldTip = (need: number, held: number | null, unit: string) => (held == null ? `No inventory read has given your ${unit} yet.` : need > held ? `More than the ${fig(held)} ${unit} you hold: ${fig(need - held)} short.` : `You hold ${fig(held)} ${unit}.`);
  /** What is unfolded under the list: the tier's reasons, what is in hand, what goes with the build. */
  const open = $state({ why: false, hand: false, extras: false });
  // The tier's reasons: what puts it in the tier (a line per mod or item, the first few shown), then capacity and Forma.
  const LEAD_SHOWN = 3;
  let whyOpen = $state(false);
  const leadN = $derived(Math.max(1, t.limits.length));
  // A mod MyOrbiter doesn't know comes first of all (it is why the tier can't be told).
  const unknownN = $derived(t.limits[0]?.kind === "unknown" ? 1 : 0);
  const first = $derived(t.reasons.slice(0, unknownN));
  const lead = $derived(t.reasons.slice(unknownN, leadN));
  const after = $derived(t.reasons.slice(leadN));
  // MyOrbiter's suggestion says what it invests in this card's figures.
  const note = $derived(noteShown(b, t));
  const lo = $derived(extras?.loadout ?? null);
  const withIt = $derived(withItLines(lo, b.arcanes.map((a) => a.path)));
  const shards = $derived(shardSlots(b, lo));
  const helminth = $derived(helminthShow(b, lo));
  const riven = $derived(extras?.riven ?? null);
  const extrasLabel = $derived(extrasWords({ riven: !!riven, withIt: withIt.length > 0, upgrades: !!extras?.upgrades?.length }));
  const melee = $derived(b.kind === "melee" || b.kind === "archmelee");
  // Kuva, Tenet and Coda weapons: the bonus element that suits this build, worked out from its mods.
  const element = $derived.by(() => {
    const it = model.catalogByUnique.get(b.item);
    return it ? bonusElement(b, it, model.catalogByUnique) : null;
  });
  const ELEMENT_TIP = "Kuva and Tenet weapons get a bonus element when they are made: the element of the Lich's or Sister's progenitor Warframe. Coda weapons come with one too. MyOrbiter works it out from this build's mods: the element the bonus can take over from one of them while they still combine the same way (combining as the wiki describes it).";
  const variants = $derived(extras?.variants ?? []);
  // "Default" (gear without variants: companions, archwings, Necramechs) says nothing as a title.
  const variantLabel = $derived.by(() => {
    const l = variants.find((v) => v.id === extras?.variant)?.label ?? variants[0]?.label ?? null;
    return l === "Default" && variants.length < 2 ? null : l;
  });
  const site = $derived(typeof b.source === "object" ? b.source : null);
  // MyOrbiter's suggestion: the source line says whose it is; the title says which variant.
  const title = $derived(b.source === "orbiter" && !shown.saved ? (variantLabel ?? "Suggested build") : buildTitle(b));
  // MyOrbiter's live suggestion with a copy saved: the star is the copy's.
  const fav = $derived(!!(b.favourite || shown.copy?.favourite));
  // Capacity: how full, and how far over when it doesn't fit.
  const over = $derived(Math.max(0, t.drain - t.capacity));
  const doubled = $derived(t.catalyst ? t.rank / Math.max(1, t.capacity) : null);

  const ICON: Partial<Record<MissingLine["kind"], string>> = { forma: "foundry", umbraForma: "foundry", catalyst: "foundry", exilus: "foundry", arcaneAdapter: "foundry", shard: "archon-shard" };
  const LINE_ICON: Partial<Record<WithItLine["key"], GameIconName>> = { companion: "companions", primer: "companions", support: "secondary", focus: "amp" };
  const LINE_GLYPH: Partial<Record<WithItLine["key"], string>> = { arcanes: "arcanes", set: "sets" };
  const SHARD_TINT: Record<string, string> = { crimson: "#d0574a", azure: "#6ea8dc", amber: "#e2a94a", violet: "#a78bd4", topaz: "#d98b3a", emerald: "#6fb77a" };
  const hosts = (src: string) => [...new Set(src.split(/\s*;\s*/).map((u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } }).filter(Boolean))].join(", ");
  const HELD_WORD = (o: boolean | null) => (o === true ? "You hold it." : o === false ? "You don't hold it." : "MyOrbiter can't see this yet.");
  const pickTip = (p: LoadoutPick) => `${p.name}${p.on ? ` (on ${p.on})` : ""}\n${p.reason}\n${HELD_WORD(p.owned)}${p.source ? `\nRead on ${hosts(p.source)}` : ""}`;
  const marketBacked = $derived(!!riven && riven.ideal.positives.some((x) => x.basis !== "rule"));
</script>

{#snippet foldButton(k: keyof typeof open, label: string, what: string)}
  <button type="button" class="link fold" data-fold={k} data-card={k === "extras" && !open.extras ? "withit" : undefined} aria-expanded={open[k]} title={open[k] ? "Fold it away" : what} onclick={() => (open[k] = !open[k])}><span class="chev" class:open={open[k]} aria-hidden="true">›</span><span>{label}</span></button>
{/snippet}

{#snippet line(l: MissingLine)}
  <li class="ln {l.have}" class:long={l.kind !== "mod" && l.kind !== "arcane"}>
    <span class="mk" title={haveWord(l)}>{HAVE_MARK[l.have].mark}</span>
    <span class="what">
      {#if l.kind === "mod" || l.kind === "arcane"}<b class="nm" use:info={{ name: l.name, unique: l.path ?? null }}>{lineName(l)}</b>
      {:else}<b class="nm plain">{#if ICON[l.kind]}<GameIcon name={ICON[l.kind] as "foundry"} size={13} />{/if}{l.name}</b>{/if}
      <span class="tx" title={l.kind === "mod" ? l.text : null}>{needText(l)}</span>
    </span>
    {#if toGet(l)}
      <span class="buy"><span class="pr" title={costTip(l)}>{#if l.cost != null}<P v={l.cost} />{:else}<span class="dim">–</span>{/if}</span>{#if buyable(l)}<SellerWhisper name={l.name} unique={l.path ?? null} maxed={!!l.costMaxed} />{/if}</span>
    {:else if l.kind === "mod" && l.have === "short" && l.endo}
      <span class="buy endo" title="Endo to rank it from what you hold to the build's rank"><GameIcon name="endo" size={12} />{fig(l.endo)}</span>
    {/if}
  </li>
{/snippet}

<article class="build" class:fav data-place={shown.place} aria-label="{title}{b.author ? ` by ${b.author}` : ''}">
  <header class="hd">
    <div class="who">
      <span class="src" class:myorbiter={b.source === "orbiter"} title={b.source === "orbiter" ? "MyOrbiter's own starting point, from the mods you hold (an aura or stance to get is marked not owned): not a player's build" : site ? `From ${site.site}` : b.source === "mine" ? "A build you made" : "A build you pasted"}>{sourceName(b.source)}</span>
      <h3 class="name-mark">{title}</h3>
      <span class="meta">
        <span class="intier" title={t.unsure ? UNSURE_TIP : TIER_TIP[t.tier]}><span class="tmark t-{t.unsure ? 'unsure' : t.tier}" aria-hidden="true"><i></i><i></i><i></i></span>{tierWord(t)}</span>
        <!-- One the player made says Yours above already. -->
        {#if shown.saved && b.source !== "mine"}<span class="tag good" title="Saved in your builds">Yours</span>{/if}
        {#if shown.copy}<span class="tag ok" title="A copy of it as it is now is in your builds ({shown.copy.favourite ? 'starred' : 'saved'}): this one goes on changing with your mods">Saved</span>{/if}
        {#if b.author}<span>by {b.author}</span>{/if}
        {#if b.basedOn}{@const on = b.basedOn}<span title="You changed it from this build; the site's votes and date stay with the site's">{basedOnLine(b)}</span>{#if openable(on.url)}<button type="button" class="link out" title="Open the build it was based on, on {on.site}, in your browser" aria-busy={links.isOpening(on.url)} onclick={() => openUrl(on.url)}><Opening url={on.url}>{on.site}<Icon name="external" size={11} /></Opening></button>{/if}{/if}
        {#if b.votes != null}<span title="Votes on {site?.site ?? 'its site'}">▲ {b.votes.toLocaleString("en")}</span>{/if}
        {#if b.source !== "orbiter" || shown.saved}<span title={b.updatedAt != null ? `Its source last changed it on ${new Date(b.updatedAt).toLocaleDateString()}` : `Added to MyOrbiter on ${new Date(b.importedAt).toLocaleDateString()}`}>{ageLine(b, now)}</span>{/if}
        {#if b.gameUpdate}<span title="The game update it was made for">Update {b.gameUpdate}</span>{/if}
        {#if b.tags?.length}<span class="tags">{#each b.tags as tg (tg)}<span class="tagc" title="{familyOfTag(tg)}: {tg}">{tg}</span>{/each}</span>{/if}
        {#if site && openable(site.url)}<button type="button" class="link out" title="Open it on {site.site}, in your browser" aria-busy={links.isOpening(site.url)} onclick={() => openUrl(site.url)}><Opening url={site.url}>{site.site}<Icon name="external" size={11} /></Opening></button>{:else if site}<span class="dim" title="MyOrbiter opens links only to the sites it knows (warframe.market, the wiki, Overframe, Nox's Frame), so this one stays as text">{site.site}</span>{/if}
      </span>
      {#if variants.length > 1 && extras?.onvariant}
        <div class="vars" data-card="variants" role="radiogroup" aria-label="MyOrbiter's variants">
          <span class="register">Variant</span>
          {#each variants as v (v.id)}
            {@const on = (extras.variant ?? variants[0].id) === v.id}
            <button type="button" role="radio" class="var" class:on aria-checked={on} title={on ? `Showing the ${v.label} variant (${v.tags.join(", ")})` : `Show MyOrbiter's ${v.label} variant instead (${v.tags.join(", ")})`} onclick={() => extras.onvariant?.(v.id)}>{v.label}</button>
          {/each}
        </div>
      {/if}
    </div>
    <div class="acts">
      <button type="button" class="star" class:on={fav} aria-pressed={fav} title={fav ? "A favourite: shown first. Click to unstar" : shown.saved ? "Star it: favourites come first" : "Star it: saves it to your builds, first of the item's builds"} onclick={onfav}><span class="glyph" aria-hidden="true" use:pop={{ on: fav, of: b.id }}>{fav ? "★" : "☆"}</span></button>
      {#if onsave}<button type="button" title="Save a copy to your builds, to keep it and change it" onclick={onsave}>Save</button>{/if}
      <button type="button" title={shown.saved && b.source !== "orbiter" ? "Change its mods, arcanes, shards and Helminth" : "Change a copy of it: saved as yours"} onclick={onedit}><Icon name="pencil" size={12} /> {shown.saved && b.source !== "orbiter" ? "Edit" : "Edit a copy"}</button>
      {#if ondelete}<button type="button" class="del" title="Delete it from your builds (you get a few seconds to undo)" onclick={ondelete}><Icon name="trash" size={12} /></button>{/if}
    </div>
  </header>

  <div class="body">
    <div class="gridcol">
      <ModGrid {model} build={b} tier={t} {report} why={extras?.why ?? null} {shards} {helminth} />
      {#if b.parts?.length}<p class="parts dim small">With {b.parts.map((p) => model.nameOf(p)).join(", ")}</p>{/if}
      {#if element}
        <p class="elem" data-card="element" title={ELEMENT_TIP}>
          <span class="register">Bonus element</span>
          {#if element.element}<b class="name-mark">{ELEMENT_LABEL[element.element]}</b>{:else}<span class="dim">None to suggest</span>{/if}
          <span class="dim small">{element.why}</span>
        </p>
      {/if}
    </div>

    <section class="miss" aria-label="What it still needs">
      <div class="sum-line">
        <h4 class="register">
          {#if readyBuild(report)}<span class="all">{haveAllWord(emptySlots(b, model.catalogByUnique.get(b.item)))}</span>{:else}What it still needs · <span class="cnt" class:none={!needs.get.length}>{buildStatus(buildCount(report))}</span>{/if}
        </h4>
        {#if needs.total || report.endo || report.credits}
          <p class="total" data-card="needs-total">
            {#if needs.total}<b>{needs.total}</b>{/if}
            {#if cost && (report.endo || report.credits)}
              <span class="rank"><span class="dim">Ranking:</span>
                <span class="fig" class:over={!!cost.endo.short} title="Endo to rank every mod as the build wants{cost.partial ? ' (partial)' : ''}. {heldTip(report.endo, wallet.endo, 'Endo')}"><GameIcon name="endo" size={12} />{fig(report.endo)} Endo <span class="held">({heldWord(cost.endo)})</span></span>
                <span class="fig" class:over={!!cost.credits.short} title="Credits to rank every mod as the build wants{cost.partial ? ' (partial)' : ''}. {heldTip(report.credits, wallet.credits, 'credits')}"><GameIcon name="credits" size={12} />{fig(report.credits)} credits <span class="held">({heldWord(cost.credits)})</span></span>
              </span>
            {/if}
          </p>
        {/if}
      </div>
      {#if needs.left || cost?.note}<p class="left">{[needs.left, cost?.note].filter(Boolean).join(" ")}</p>{/if}
      {#if needs.get.length}<ul class="lines">{#each needs.get as l, i (`${l.kind}${l.path ?? l.name}${l.costMaxed ? "max" : ""}${i}`)}{@render line(l)}{/each}</ul>{/if}
      {#if needs.unchecked.length}
        <h5 class="register">Couldn't be checked</h5>
        <ul class="lines" aria-label="Couldn't be checked">{#each needs.unchecked as l, i (`${l.kind}${l.path ?? l.name}${i}`)}{@render line(l)}{/each}</ul>
      {/if}
    </section>

    <!-- What the build costs in capacity, what is in hand and what goes with it: a fold each. -->
    <div class="folds">
      <div class="fbar">
        <span class="fgroup">{@render foldButton("why", capacityWords(t), "Its tier, its capacity, where the Forma go, and what puts it in its tier")}
        {#if t.unsure}<span class="tag alert" title={UNSURE_TIP}>{tierWord(t)}</span>{/if}
        {#if !t.fits}<span class="tag alert" title="Even with the Catalyst and Forma, the mods drain more than the capacity">Doesn't fit{over ? `: ${over} over` : ""}</span>{/if}</span>
        {#if needs.have.length}{@render foldButton("hand", `In hand: ${needs.have.length}`, "What you already have for it")}{/if}
        {#if extrasLabel}{@render foldButton("extras", extrasLabel, "What suits this build beside its own slots")}{/if}
      </div>
      {#if open.why}<div transition:reveal><div class="fbody">
        <section class="tier" aria-label="What it takes">
          <div class="tline" title={t.unsure ? UNSURE_TIP : TIER_TIP[t.tier]}>
            <span class="tmark t-{t.unsure ? 'unsure' : t.tier}" aria-hidden="true"><i></i><i></i><i></i></span>
            <b class="name-mark">{tierWord(t)}</b>
          </div>
          <span class="register capword">Capacity</span>
          <div class="cap" title="Capacity: the mods drain {t.drain} of {t.capacity}{t.catalyst ? ` (rank ${t.rank}, doubled by the ${b.kind === 'warframe' || b.kind === 'companion' || b.kind === 'archwing' || b.kind === 'necramech' ? 'Reactor' : 'Catalyst'}, plus the aura or stance)` : ` (rank ${t.rank}, plus the aura or stance)`}">
            <span class="meter"><Segments key="build:{b.id}" value={Math.max(0, t.drain)} max={Math.max(1, t.capacity)} tone={over > 0 ? "var(--oxblood)" : undefined} fill label="Capacity: {t.drain} of {t.capacity}" />{#if doubled}<span class="half" style:left="{doubled * 100}%"></span>{/if}</span>
            <span class="nums"><b>{t.drain}</b><span class="dim">/{t.capacity}</span>{#if over}<span class="bad small"> {over} over</span>{/if}</span>
          </div>
          <ul class="reasons">
            {#each first as r, i (i)}<li class="sum">{r}</li>{/each}
            {#each after as r, i (i)}<li class="sum">{r}</li>{/each}
            {#each lead.slice(0, LEAD_SHOWN) as r, i (i)}<li>{r}</li>{/each}
            {#if lead.length > LEAD_SHOWN}
              {#if whyOpen}<div class="more" transition:reveal>{#each lead.slice(LEAD_SHOWN) as r, i (i)}<li>{r}</li>{/each}</div>{/if}
              <li class="fold"><button type="button" class="link" aria-expanded={whyOpen} title={whyOpen ? "Show fewer" : "Every mod and item that puts it in this tier"} onclick={() => (whyOpen = !whyOpen)}><span class="chev" class:open={whyOpen} aria-hidden="true">›</span> {whyOpen ? "Fewer" : `${lead.length - LEAD_SHOWN} more`}</button></li>
            {/if}
          </ul>
        </section>
      </div></div>{/if}
      {#if open.hand}<div transition:reveal><div class="fbody"><ul class="lines" aria-label="In hand">{#each needs.have as l, i (`${l.kind}${l.path ?? l.name}${i}`)}{@render line(l)}{/each}</ul></div></div>{/if}
      {#if open.extras}<div transition:reveal><div class="fbody">
        {#if withIt.length || riven}
          <section class="withit" data-card="withit" aria-label="With it">
            <h4 class="register">With it</h4>
            <ul class="wl">
              {#if riven}
                {@const ideal = riven.ideal}
                <li class="wrow riv">
                  <span class="wlab"><GameIcon name="riven" size={14} />Ideal riven</span>
                  <span class="wbody">
                    <span class="rvline">
                      {#each ideal.positives as x, i (x.slug)}{#if i}<span class="sep" aria-hidden="true">·</span>{/if}<b class="rs" class:mkt={x.basis !== "rule"} title="{x.stat}: {x.why}\n{BASIS_WORD[x.basis][0].toUpperCase() + BASIS_WORD[x.basis].slice(1)}">{rivenShort(x, melee)}</b>{/each}
                      {#if ideal.negatives.length}<span class="harm" title="Negatives that cost this weapon little:\n{ideal.negatives.map((n) => `−${n.stat}: ${n.why}`).join('\n')}">harmless: {ideal.negatives.slice(0, 3).map((n) => `−${rivenShort(n, melee)}`).join(" · ")}</span>{/if}
                    </span>
                    <span class="rvsrc">
                      <span title={ideal.label}>MyOrbiter's rule{#if marketBacked} <span class="mkey">· <i></i>what players pay most for on warframe.market ({ideal.basedOn.auctions} listed)</span>{:else if ideal.basedOn.auctions}, too few listings read to say what players pay most for on warframe.market{:else}; nothing read from warframe.market for it yet (the Rivens page reads it){/if}</span>
                      <span title="{ideal.disposition.note}\n{ideal.disposition.source}">Dispositions are flat since Hotfix 44.1.3</span>
                    </span>
                    {#if riven.yours?.length}
                      <span class="yours"><span class="register">Yours</span>
                        {#each riven.yours.slice(0, 3) as y (y.riven.id)}
                          <span class="yr" class:good={y.fit.wanted === y.fit.of && y.fit.negative !== "hurts"} title="Your {y.riven.weapon} {y.riven.name} ({y.riven.grade}): {y.fit.text}"><span class="yn">{y.riven.name}</span> <span class="yf">{y.fit.wanted}/{y.fit.of}{y.fit.curse ? ` · −${y.fit.curse} ${y.fit.negative === "harmless" ? "harmless" : y.fit.negative === "hurts" ? "hurts" : "mild"}` : ""}</span></span>
                        {/each}
                      </span>
                    {/if}
                  </span>
                </li>
              {/if}
              {#each withIt as l (l.key + l.label)}
                <li class="wrow" title={l.title ?? null}>
                  <span class="wlab">
                    {#if l.key === "element"}<span class="gem" style:--tint={l.colour ? SHARD_TINT[l.colour] : "var(--platinum-deep)"} aria-hidden="true"></span>
                    {:else if LINE_ICON[l.key]}<GameIcon name={LINE_ICON[l.key]!} size={14} />
                    {:else if LINE_GLYPH[l.key]}<Icon name={LINE_GLYPH[l.key]!} size={13} />{/if}{l.label}
                  </span>
                  <span class="wbody">
                    {#each l.picks as p, i (p.name + i)}
                      <span class="pk" class:no={p.owned === false} title={pickTip(p)}>
                        <Thumb file={model.imageOf(p.name)} size={18} of={p.name} />
                        <span class="pn">{p.name}</span>
                        {#if p.owned === true}<span class="om ok" aria-label="You hold it">✓</span>{:else if p.owned === false}<span class="om no" aria-label="You don't hold it">✕</span>{/if}
                      </span>
                    {/each}
                    {#if l.text}<span class="wt">{l.text}</span>{/if}
                  </span>
                </li>
              {/each}
            </ul>
          </section>
        {/if}
        {#if extras?.upgrades?.length}
          <section class="ups" aria-label="Better if you get">
            <h4 class="register">Better if you get</h4>
            <ul>{#each extras.upgrades.slice(0, 5) as u (u.name)}<li title={u.reason}><b>{u.name}</b>{#if u.replaces}{" "}<span class="dim">for {u.replaces}</span>{/if}</li>{/each}</ul>
          </section>
        {/if}
      </div></div>{/if}
    </div>
    {#if note}<p class="note dim small" title={note}>{note}</p>{/if}
  </div>
</article>

<style>
  .build { border: 1px solid var(--rule); background: var(--plate-sheen), var(--plate); box-shadow: var(--plate-light); clip-path: var(--cut); }
  .build.fav { border-color: color-mix(in srgb, var(--gold) 40%, var(--rule)); }
  .hd { display: flex; align-items: flex-start; gap: 1rem; padding: .75rem .9rem .6rem; border-bottom: 1px solid var(--rule); }
  .who { display: grid; gap: .25rem; min-width: 0; flex: 1; }
  .src { justify-self: start; font-family: var(--face-register); font-size: .7rem; letter-spacing: .14em; text-transform: uppercase; color: var(--sec); }
  .src.myorbiter { color: var(--platinum-dim); }
  .src.myorbiter::before { content: "◆ "; color: var(--sec); }
  .who h3 { margin: 0; font-size: 1.15rem; line-height: 1; }
  .meta { display: flex; flex-wrap: wrap; align-items: center; gap: .2rem .9rem; font-size: .78rem; color: var(--platinum-deep); }
  /* The build's tier, as on its tab: rising bars and the word. */
  .intier { display: inline-flex; align-items: center; gap: .4rem; color: var(--platinum-dim); }
  .out { display: inline-flex; align-items: center; gap: .25rem; font-size: .78rem; }
  .acts { display: flex; align-items: center; gap: .35rem; flex: none; }
  .acts button { padding: .32rem .6rem; font-size: 11px; display: inline-flex; align-items: center; gap: .3rem; }
  .star { min-width: 2rem; justify-content: center; font-size: .95rem !important; color: var(--platinum-dim); }
  .star.on { color: var(--gold); border-color: var(--gold-dim); }
  .glyph { display: inline-block; line-height: 1; }
  .glyph:global([data-pop]) { animation: pop var(--snap) var(--out); }
  .del:hover:not(:disabled) { color: var(--oxblood); border-color: color-mix(in srgb, var(--oxblood) 55%, transparent); }

  /* The card's own width decides its rows' columns (the container of the rules at the end). */
  .body { display: grid; grid-template-columns: minmax(0, 1fr); gap: .9rem; padding: .9rem; container-type: inline-size; }
  .gridcol { min-width: 0; }
  .parts { margin: .4rem 0 0; }
  /* The bonus element: a register label, the element, then why on the same line when it fits. */
  .elem { display: flex; flex-wrap: wrap; align-items: baseline; gap: .15rem .55rem; margin: .5rem 0 0; }
  .elem .register { font-size: 11px; }
  .elem b { font-size: .9rem; color: var(--platinum); }
  .sum-line { display: flex; flex-wrap: wrap; align-items: baseline; gap: .15rem 1.4rem; margin-bottom: .4rem; }
  .sum-line h4, .sum-line .total { margin: 0; }
  .sum-line .total { flex-grow: 1; max-width: none; }
  .folds { display: grid; gap: .7rem; min-width: 0; padding-top: .6rem; border-top: 1px solid var(--rule); }
  .fbar { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem 1.4rem; }
  .fbar .fold { display: inline-flex; align-items: center; gap: .35rem; font-size: .8rem; text-align: left; text-decoration: none; }
  .fbar .fold > :last-child { text-decoration: underline; text-decoration-color: var(--rule-bright); text-underline-offset: 3px; }
  .fgroup { display: inline-flex; flex-wrap: wrap; align-items: center; gap: .3rem .6rem; }
  .fbody { display: grid; gap: .9rem; min-width: 0; padding-bottom: .2rem; }

  .tline { display: flex; align-items: baseline; gap: .55rem; flex-wrap: wrap; }
  .tline .name-mark { font-size: 1.05rem; color: var(--sec); }
  /* The tier as rising bars: one, two, three lit. */
  .tmark { display: inline-flex; align-items: flex-end; gap: 2px; height: .8rem; align-self: center; }
  .tmark i { width: 4px; background: var(--rule-bright); }
  .tmark i:nth-child(1) { height: 40%; }
  .tmark i:nth-child(2) { height: 70%; }
  .tmark i:nth-child(3) { height: 100%; }
  .t-low i:nth-child(1), .t-medium i:nth-child(-n + 2), .t-high i { background: var(--sec); }
  .capword { display: block; margin-top: .55rem; font-size: 11px; }
  .cap { display: flex; align-items: center; gap: .7rem; max-width: 34rem; margin: .3rem 0 .35rem; }
  .tags { display: inline-flex; flex-wrap: wrap; gap: .25rem; }
  .tagc { padding: .02rem .4rem; border: 1px solid color-mix(in srgb, var(--sec) 40%, var(--rule)); color: var(--platinum-dim); font-size: .72rem; }
  .meter { position: relative; flex: 1; display: flex; min-width: 0; }
  /* Where the rank alone ends: the Catalyst or Reactor doubles past it. */
  .half { position: absolute; top: -2px; bottom: -2px; width: 1px; background: var(--platinum-dim); }
  .nums { font-family: var(--face-figures); font-size: .78rem; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .nums b { color: var(--platinum); }
  .bad { color: var(--oxblood); }
  .reasons { max-width: 80ch; margin: 0; padding-left: 1rem; display: grid; gap: .2rem; font-size: .8rem; color: var(--platinum-dim); line-height: 1.45; }
  .reasons .sum { color: var(--platinum); }
  .reasons .more { display: grid; gap: .2rem; }
  .reasons .fold { list-style: none; margin-left: -1rem; }
  .reasons .fold .link { display: inline-flex; align-items: center; gap: .35rem; font-size: .78rem; }

  .miss h5 { margin: .7rem 0 .3rem; font-size: 11px; }
  .miss h4, .withit h4, .ups h4 { margin: 0 0 .4rem; display: flex; align-items: center; flex-wrap: wrap; gap: .3rem .8rem; }
  .cnt { color: var(--alert); }
  .cnt.none { color: var(--platinum-dim); }
  .all { color: var(--verdigris); }
  .lines { list-style: none; margin: 0; padding: 0; display: grid; }
  .ln { display: grid; grid-template-columns: 1.1rem minmax(0, 1fr) auto; gap: .5rem; align-items: center; padding: .3rem 0; border-top: 1px solid var(--rule); }
  .mk { width: 1rem; height: 1rem; display: grid; place-items: center; font-size: .62rem; font-weight: 700; color: var(--slab); background: var(--platinum-deep); }
  .ok .mk { background: none; color: var(--verdigris); border: 1px solid color-mix(in srgb, var(--verdigris) 50%, transparent); }
  .missing .mk { background: var(--oxblood); }
  .short .mk { background: var(--alert); }
  /* The name, then where it's from beside it; under it where the row is too narrow for both, the same in every row. */
  .what { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 .8rem; min-width: 0; }
  .what .nm { flex: 1 1 11rem; min-width: 0; }
  .what .tx { flex: 2 1 14rem; min-width: 0; }
  /* What isn't a mod or an arcane says more: its words take the whole width under the name. */
  .long { align-items: start; }
  .long .mk { margin-top: .15rem; }
  .long .tx { flex-basis: 100%; }
  .nm { font-size: .86rem; font-weight: 500; color: var(--platinum); text-align: left; }
  .nm.plain { display: inline-flex; align-items: center; gap: .3rem; font-weight: 500; }
  .endo { font-family: var(--face-register); font-size: .82rem; color: var(--platinum-dim); }
  /* What it adds up to: the platinum first, then the ranking against what the last inventory read holds. */
  .total { display: flex; flex-wrap: wrap; align-items: baseline; gap: .15rem .9rem; margin: 0 0 .35rem; font-size: .84rem; color: var(--platinum-dim); }
  .total b { font-weight: 600; font-size: .95rem; color: var(--platinum); }
  .rank { display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: .1rem .7rem; }
  .fig { display: inline-flex; align-items: center; gap: .25rem; white-space: nowrap; }
  .fig.over { color: var(--alert); }
  .left { margin: 0 0 .4rem; font-size: .78rem; line-height: 1.45; color: var(--platinum-dim); }
  .tx { font-size: .78rem; color: var(--platinum-dim); line-height: 1.4; }
  .buy { display: inline-flex; align-items: center; gap: .6rem; white-space: nowrap; }
  .pr { min-width: 3.4rem; text-align: right; }
  .chev { display: inline-block; transition: transform var(--quick) var(--out); }
  .chev.open { transform: rotate(90deg); }
  /* Variants: small plates under the title, the one shown lit in the section's colour. */
  .vars { display: flex; flex-wrap: wrap; align-items: center; gap: .3rem; margin-top: .2rem; }
  .vars .register { font-size: 11px; margin-right: .2rem; }
  .var { padding: .16rem .55rem; font-family: var(--face-text); font-size: .76rem; letter-spacing: 0; text-transform: none; color: var(--platinum-dim); }
  .var.on { color: var(--slab); background: var(--sec); border-color: var(--sec); }
  .var:focus-visible { outline: 2px solid var(--sec); outline-offset: 2px; }

  /* With it: one line each, a label on the left, the picks as small chips with what you hold. */
  .wl { list-style: none; margin: 0; padding: 0; display: grid; }
  .wrow { display: grid; grid-template-columns: 7.2rem minmax(0, 1fr); gap: .6rem; align-items: start; padding: .32rem 0; border-top: 1px solid var(--rule); }
  .wlab { display: inline-flex; align-items: center; gap: .35rem; padding-top: .18rem; font-family: var(--face-register); font-size: .7rem; letter-spacing: .12em; text-transform: uppercase; color: var(--platinum-deep); }
  .wbody { display: flex; flex-wrap: wrap; align-items: center; gap: .3rem .35rem; min-width: 0; font-size: .8rem; color: var(--platinum-dim); }
  .gem { width: .7rem; height: .85rem; flex: none; background: var(--tint); clip-path: polygon(50% 0, 100% 30%, 100% 70%, 50% 100%, 0 70%, 0 30%); }
  .pk { display: inline-flex; align-items: center; gap: .3rem; max-width: 100%; padding: .08rem .4rem .08rem .1rem; background: var(--well); border: 1px solid var(--rule); }
  .pk.no { border-style: dashed; }
  .pk.no :global(.thumb) { opacity: .5; }
  .pn { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--platinum); font-size: .78rem; }
  .om { font-size: .62rem; font-weight: 700; }
  .om.ok { color: var(--verdigris); }
  .om.no { color: var(--oxblood); }
  .wt { font-size: .76rem; color: var(--platinum-deep); }
  /* The ideal riven: its three stats as players write them, a gold underline where the market agrees. */
  .riv .wbody { display: grid; gap: .2rem; }
  .rvline { display: flex; flex-wrap: wrap; align-items: baseline; gap: .1rem .4rem; }
  .rs { font-family: var(--face-mark); font-size: 1rem; font-weight: 700; letter-spacing: .02em; color: var(--platinum); }
  .rs.mkt { box-shadow: inset 0 -2px 0 var(--gold-dim); }
  .sep { color: var(--platinum-deep); }
  .harm { margin-left: .4rem; font-size: .78rem; color: var(--platinum-dim); }
  .rvsrc { display: flex; flex-wrap: wrap; gap: .1rem .9rem; font-size: .72rem; color: var(--platinum-deep); }
  .mkey i { display: inline-block; width: .8rem; height: 2px; margin: 0 .25rem .2rem 0; vertical-align: middle; background: var(--gold-dim); }
  .yours { display: flex; flex-wrap: wrap; align-items: center; gap: .3rem; margin-top: .1rem; }
  .yours .register { font-size: 11px; margin-right: .1rem; }
  .yr { padding: .06rem .45rem; border: 1px solid var(--rule); background: var(--well); font-size: .76rem; }
  .yr .yn { color: var(--platinum); }
  .yr .yf { color: var(--platinum-deep); font-variant-numeric: tabular-nums; }
  .yr.good { border-color: color-mix(in srgb, var(--verdigris) 45%, var(--rule)); }
  :global(html[data-room~="lt760"]) .wrow { grid-template-columns: 1fr; gap: .2rem; }
  .ups ul { margin: 0; padding-left: 1rem; font-size: .8rem; display: grid; gap: .15rem; }
  .ups b { font-weight: 500; color: var(--platinum); }
  .note { max-width: 80ch; margin: 0; white-space: pre-line; display: -webkit-box; -webkit-line-clamp: 4; line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; line-height: 1.5; }
  /* Room for columns: the name, where it is from, the price and the seller, one line a row. */
  @container (min-width: 44rem) {
    .ln { grid-template-columns: 1.1rem minmax(0, 1fr) minmax(0, 1.4fr) minmax(14.5rem, auto); gap: .5rem .9rem; }
    .what { display: contents; }
    .long .tx { grid-column: 3 / -1; }
  }
</style>
