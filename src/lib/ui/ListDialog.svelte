<script lang="ts">
  import { dailyPriceTitle } from "../core/dailyPrice";
  import { untrack } from "svelte";
  import HelpMark from "./HelpMark.svelte";
  import { scrim } from "./scrim";
  // The Sell form, over whatever page you're on: priced at the cheapest seller who is
  // in game right now, with the quantity set to what you can spare. Added to a listing already
  // up, at that listing's own price, unless another is typed: that one sets every copy's.
  import type { Model } from "../core/model";
  import { referencePrice } from "../core/market";
  import { underHalfDaily } from "../core/farTooLow";
  import { settingsNotRead, type MarketSettings } from "../backend";
  import { BAND_WORDS } from "../core/drift";
  import type { DucatOptions } from "../core/advice";
  import { crackLeansOn, relicCrackToSell } from "../core/spares";
  import { bothWorths, crackAdvice, crackDepends, crackFigures, dependsWords, guessFloorWords, leansWords } from "../core/crackWords";
  import { catOfItem, minimumForItem, neverHeld, neverNames, neverWhy, sellAgainTakes, unreadListingWords } from "../core/bulk";
  import { KEEP_UNCHECKED_WARNING, cantTellLine, formRoom, keepUnchecked, spareLine, tooManyLine } from "../core/listGuard";
  import { mkt, type Draft } from "../marketStore.svelte";
  import { proxy } from "../proxy.svelte";
  import { MAX_PLAT, MAX_QTY, amountProblem, overQtyCap, shown, wholeIn } from "../core/amounts";
  import { addLabel, addNote, type Adding } from "../core/listingAdd";
  import Named from "./Named.svelte";
  import P from "./P.svelte";
  import GameIcon from "./GameIcon.svelte";
  import ProgressButton from "./ProgressButton.svelte";
  import { refocus } from "./refocus";
  import { trap } from "./trap";
  import { opens, pulse, shade } from "../motion";
  import { CATEGORY_WORD } from "../core/sparesRules";

  // market: your Orders settings, so the form can say when a price is under the floor the
  // repricer holds listings at.
  let { model, go, market = null, advice = null, onsellagain = () => {} }: { model: Model; go: (tab: string) => void; market?: MarketSettings | null; advice?: DucatOptions | null; onsellagain?: (ids: string[]) => void } = $props();

  const open = $derived(!!(mkt.draft || mkt.draftError || mkt.drafting || mkt.draftDone));
  const d = $derived(mkt.draft);
  const existing = $derived(d ? mkt.existingFor(d) : null);
  const item = $derived(d ? mkt.item(d.itemId) : undefined);
  const median = $derived(d && item ? referencePrice(model, item, d.rank, d.subtype) : null);
  const low = $derived(d?.platinum != null && !!item && underHalfDaily(model, item, d.rank, d.subtype, d.platinum));
  /** The item's minimum price (its Sell spares category's, or the global one): nothing is listed under it. */
  const minimum = $derived(market && item ? minimumForItem(market, model, item) : (market?.minPrice ?? null));
  /** "relic minimum" when its category has its own, "minimum" for the global one. */
  const minimumWords = $derived.by(() => {
    const cat = item ? catOfItem(model, item) : null;
    return cat && market?.minByCategory?.[cat] != null ? `${CATEGORY_WORD[cat]} minimum` : "minimum";
  });
  const underMinimum = $derived(d?.platinum != null && minimum != null && d.platinum < minimum);
  /**
   * The lowest price Orders' repricer keeps this listing at once it is up at the price typed, asked
   * of the store (marketStore › formFloor, which is planFor's floor): your floors, a relic's crack
   * value while it sells for more (not one resting on a reward's guessed price: onGuess), a prime's
   * ducats, the minimum and the share of the market value. Null until the order book is read.
   */
  const floor = $derived(market && d ? mkt.formFloor(model, market, d) : null);
  /** Apply automatically sends nothing at this start: the saved settings weren't read (marketStore › reprice). */
  const held = $derived.by(() => (void market, settingsNotRead()));
  const underFloor = $derived(d?.platinum != null && floor != null && d.platinum < floor);
  /**
   * Why Apply automatically, where it is what reprices, wouldn't send a raise that Reprice pressed
   * by hand would (marketStore › formTimedHold): "band", too small a change for the pass on the
   * timer; "unplaced", a Prime blueprint whose price that pass leaves to the player.
   */
  const timedHold = $derived(market && d && market.auto && !held ? mkt.formTimedHold(model, market, d) : null);
  /** What the form names as repricing the listing: the button on Orders where Apply automatically is off, sends nothing at this start, or leaves this listing's price to the player. */
  const reprice = $derived(market?.auto && !held && timedHold !== "unplaced" ? "Apply automatically" : "Reprice on Orders");
  /**
   * What the form names as repricing would raise the price typed (marketStore › formPlan). Under a
   * floor it isn't always so: a share of the market value within the dead band of the price is too
   * small a change to send (core/drift.ts; for Apply automatically also with nobody to follow, where
   * Reprice by hand sends it), and only a reward's guessed price may ask for more
   * (GuessedPlan.heldByGuess). The form promises a raise only then.
   */
  const raised = $derived.by(() => {
    if (!market || !d || d.platinum == null) return false;
    const p = mkt.formPlan(model, market, d);
    return !!p && p.change && p.target > d.platinum && timedHold !== "band";
  });
  /**
   * The price typed is under a floor that rests on a reward's guessed price (crackGuess.ts ›
   * GuessedPlan.guessFloor): no raise is for it, so the form names that floor and the reward, and
   * promises no raise to it. `to`: the sellers alone take the price to it or over, which is said as
   * following the market. Said beside the sentence of a floor that holds and is left alone, and left
   * out where a raise to such a floor comes.
   */
  const onGuess = $derived.by(() => {
    if (!market || !d || !item || d.platinum == null) return null;
    const p = mkt.formPlan(model, market, d);
    if (p?.guessFloor == null || d.platinum >= p.guessFloor) return null;
    const guess = mkt.crackGuess(model, item.name, d.subtype ?? d.subtypes?.[0] ?? null);
    return guess ? { guess, floor: p.guessFloor, price: d.platinum, to: raised && p.target >= p.guessFloor ? p.target : null } : null;
  });
  /** A relic worth no less opened than it sells for (Plan.crack), whatever price is typed: said as Orders' row says it. */
  const opened = $derived.by(() => {
    if (!market || !d) return null;
    const p = mkt.formPlan(model, market, d);
    return p?.crack?.sells != null ? { c: p.crack, leans: mkt.crackLeans(model, d, p) } : null;
  });
  /** A relic: what one crack at this refinement is worth, when the price typed is no more than that. `depends`: only with a guessed reward at what sellers ask. */
  const crackBeats = $derived.by(() => {
    if (!item || d?.platinum == null) return null;
    const { crack, guess } = relicCrackToSell(model, item.name, d.subtype ?? d.subtypes?.[0] ?? null, advice?.platPerDucat ?? 0, advice?.squad ?? 1);
    if (crack == null || d.platinum > crack) return null;
    return { crack, guess, depends: crackDepends(guess, d.platinum) ? guess : null };
  });
  /** The rewards that value counts at their ducats, their price being only what sellers ask. */
  const crackGuess = $derived(crackBeats?.guess && item ? crackLeansOn(model, item.name, advice?.platPerDucat ?? 0) : null);
  /** "An intact", "A radiant": the refinement, for the sentence that starts with it. */
  const anRefinement = $derived.by(() => {
    const ref = d?.subtype ?? "intact";
    return `${"aeiou".includes(ref.charAt(0)) ? "An" : "A"} ${ref}`;
  });
  /** A prime part's or set's ducats, when they're worth more to you (your ducat rate) than this price. */
  const ducats = $derived.by(() => {
    if (!advice || !item || d?.platinum == null) return null;
    const part = model.partByName.get(item.name)?.[0];
    const set = item.gameRef ? model.partsByParent.get(item.gameRef) : undefined;
    const n = part ? part.ducats : item.tags?.includes("set") && set?.length ? set.reduce((k, p) => k + p.ducats * p.required, 0) : 0;
    const worth = n * advice.platPerDucat;
    return n && worth >= d.platinum ? { n, worth: Math.round(worth * 10) / 10 } : null;
  });
  /** Copies already on your listing count against what you can spare. */
  const merging = $derived(!!existing && !!d?.addToExisting);
  /** The last check's own count (spareNow): what's free to go up, what's listed of it, what other listings took. */
  const now = $derived(d && item ? mkt.spareNow(model, item, d.rank, d.subtype) : null);
  /** What MyOrbiter can't tell about these copies, though they may go by hand. */
  const cantTell = $derived(d && item && typeof d.quantity === "number" ? cantTellLine({ model, index: mkt.index }, item, d.quantity, now) : null);
  /** Never more than the last check lets go, added to your listing or listed on its own. */
  const room = $derived(d?.available == null ? null : formRoom(d.available, merging, existing?.quantity ?? null, now));
  const tooMany = $derived(room != null && !!d && d.quantity > room);
  /** More than you hold at this rank / variant (counting what's listed already): that can't be delivered. */
  const heldHere = $derived.by(() => {
    if (!d || !d.held.length) return null;
    const def = d.subtypes?.[0] ?? null;
    return d.held.filter((h) => h.rank === d.rank && (h.subtype ?? def) === (d.subtype ?? def)).reduce((n, h) => n + h.count, 0);
  });
  const oversell = $derived(heldHere != null && !!d && d.quantity + (merging && existing ? existing.quantity : 0) > heldHere);
  /** None held at the rank or variant picked: nothing to list there. */
  const noneHere = $derived(heldHere === 0 && !merging);
  // When the form opens on something already listed, start from what's left to add: once per
  // form and rank / variant, so opening it again starts over.
  let sizedFor: object | null = null;
  let sized = "";
  $effect(() => {
    if (!d) return;
    const key = `${d.rank}:${d.subtype}`;
    if (sizedFor === d && sized === key) return;
    sizedFor = d;
    sized = key;
    if (existing && room != null) d.quantity = room;
  });
  // The price box follows the listing it adds to (or the order book, for a listing of its own)
  // until a price is typed.
  $effect(() => {
    if (!d) return;
    void merging;
    void existing?.platinum;
    untrack(() => mkt.fillDraftPrice());
  });
  /** The copies and price typed, against the listing they go to: what the button and the line above it say. */
  const add = $derived<Adding | null>(d && merging && existing ? { adding: d.quantity, platinum: d.platinum, listed: existing.quantity, own: existing.platinum } : null);
  /** What the send button says it sends. */
  const sendLabel = $derived(!d ? "" : add ? addLabel(add) : `Sell ${shown(d.quantity)}${d.platinum ? ` at ${d.platinum}p` : ""}`);
  /** Nothing left to add: the form only changes the listing's price. */
  const repriceOnly = $derived(merging && !!d && d.quantity === 0);
  /**
   * The listing it would change is hidden (by hand, by the last-copy rule, or left after its copies
   * went): it stays hidden. Showing it is a new offer, made on Orders and checked there.
   */
  const hiddenListing = $derived(merging && !!existing && !existing.visible);
  /** The order book couldn't be read (offline, or warframe.market down): the price is yours to set. */
  const bookFailed = $derived(!!d && !d.priced && !!mkt.draftError);

  // The form takes the focus while it's open (so Esc closes it whatever is loading), keeps Tab
  // inside it and gives the focus back to what opened it (use:trap). The price box gets it once
  // the first price is in.
  let priceInput = $state<HTMLInputElement | null>(null);
  let focusedFor: object | null = null;
  $effect(() => {
    if (!d?.priced || !priceInput || focusedFor === d) return;
    focusedFor = d;
    priceInput.focus();
  });

  // Whole numbers only: warframe.market takes whole platinum and copies, and an empty box isn't 0.
  const badNumber = $derived(d ? amountProblem(d.quantity, d.platinum, merging ? 0 : 1) : null);
  /** Added to the listing, more copies than one listing can hold (warframe.market's limit). */
  const overCap = $derived(d && merging && existing && typeof d.quantity === "number" ? overQtyCap(existing.quantity, d.quantity) : null);
  // On the never-sell list (Sell spares), or a set with a part on it, or a part of a set on it:
  // refused by the last check too; Sell again takes the entry off.
  const never = $derived(d && item && market?.spares ? neverHeld(market.spares, model, mkt.index, item) : null);
  const neverSold = $derived(!!never);
  function sellAgain() {
    if (!d || !never) return;
    onsellagain(never.by.map((b) => b.id));
    mkt.draftError = null;
  }
  /** Full mode before the first inventory read: the listing goes as typed, nothing can be checked. */
  const unchecked = $derived(keepUnchecked(model, mkt.fullMode));
  /** When a press last worked `oldRank` out again. */
  let rankAt = $state(0);
  /** A saved Mastery Rank under what its trade needs, which may be an old one: the listing goes, said first. */
  const oldRank = $derived.by(() => (void rankAt, item && !repriceOnly && !neverSold ? mkt.rankWarning(model, item) : null));
  /**
   * The inventory read can pass 3 hours while the form is open, and its rank then stops refusing. So
   * a press works the warning out again, and one that wasn't on screen holds that press: it's read
   * first, and the next press sends.
   */
  function rankFirst(): boolean {
    const said = oldRank;
    rankAt = Date.now();
    if (said || !oldRank) return false;
    // An earlier press's refusal by that rank no longer holds. (An unread order book is told by draftError too: kept.)
    if (d?.priced) mkt.draftError = null;
    return true;
  }
  const ready = $derived(
    !!d && wholeIn(d.platinum, 1, MAX_PLAT) && wholeIn(d.quantity, merging ? 0 : 1, MAX_QTY) && !oversell && !overCap && !underMinimum && !(repriceOnly && existing?.platinum === d.platinum) && !mkt.busy,
  );
  // At a start whose saved settings couldn't be read, the form asks before it sends: the never-sell
  // list, the copies to keep and the lowest prices aren't known. Asked of the form that was pressed,
  // so another one opened starts over.
  let askedFor = $state.raw<Draft | null>(null);
  const asking = $derived(!!d && askedFor === d);
  const focusIt = (node: HTMLButtonElement) => node.focus();
  function press() {
    if (rankFirst()) return;
    if (settingsNotRead()) askedFor = d;
    else void mkt.submitDraft();
  }
  function goAhead() {
    if (rankFirst()) return;
    askedFor = null;
    void mkt.submitDraft(true);
  }
  function dontSend(e: Event) {
    const bar = (e.currentTarget as HTMLElement).closest(".row");
    refocus(e.currentTarget as HTMLElement, () => bar?.querySelector<HTMLElement>("button.send"));
    askedFor = null;
  }
  /** Enter in the quantity or price box lists it, as Save does on Orders. */
  function enter(e: KeyboardEvent) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (ready) press();
  }
  // Listed: say so for a moment, then close.
  $effect(() => {
    if (!mkt.draftDone) return;
    const t = setTimeout(() => mkt.closeDraft(), 2500);
    return () => clearTimeout(t);
  });
</script>

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="scrim" use:scrim={() => mkt.closeDraft()} in:shade|global out:shade|global>
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="dialog" role="dialog" in:opens|global={{ fade: false }} out:opens|global={{ fade: false }} tabindex="-1" aria-modal="true" aria-label="Sell on warframe.market" use:trap={{ onescape: () => mkt.closeDraft() }} onclick={(e) => e.stopPropagation()}>
      <div class="register head"><span>Sell on warframe.market</span><HelpMark part="sell" /></div>

      {#if mkt.draftDone && !d}
        <p class="done" role="status">{mkt.draftDone}.</p>
        <div class="row end"><button onclick={() => mkt.closeDraft()}>Close</button></div>
      {:else if mkt.drafting && !d}
        <p class="dim">Finding {mkt.drafting} on warframe.market…</p>
      {:else if !d}
        <p class="err">{mkt.draftError}</p>
        <div class="row end"><button onclick={() => mkt.closeDraft()}>Close</button></div>
      {:else}
        <Named file={model.imageOf(d.name.replace(/ Set$/, ""))} name={d.name} size={44} />

        {#if mkt.signInRefused}
          <p class="prose">warframe.market refused MyOrbiter's sign-in (it expired, or was signed out elsewhere). Sign out on Orders, then sign in again.</p>
          <div class="row end">
            <button onclick={() => mkt.closeDraft()}>Cancel</button>
            <button class="stamp gold" onclick={() => { mkt.closeDraft(); go("market"); }}>Open Orders</button>
          </div>
        {:else if mkt.accountError}
          {#if proxy.problem}<p class="prose">You're signed in, but {proxy.problem}</p>
          {:else}<p class="prose">You're signed in, but warframe.market can't be reached right now: {mkt.accountError}. MyOrbiter tries again every minute; list it once it answers.</p>{/if}
          <div class="row end"><button onclick={() => mkt.closeDraft()}>Close</button></div>
        {:else if !mkt.linked}
          <p class="prose">Sign in to warframe.market first. MyOrbiter keeps its own sign-in; you only do it once.</p>
          <div class="row end">
            <button onclick={() => mkt.closeDraft()}>Cancel</button>
            <button class="stamp gold" onclick={() => { mkt.closeDraft(); go("market"); }}>Sign in on Orders</button>
          </div>
        {:else}
          <div class="fields">
            {#if d.maxRank != null}
              <label><span class="register">Rank</span>
                <select bind:value={d.rank} onchange={() => mkt.retarget()}>
                  {#each Array.from({ length: d.maxRank + 1 }, (_, i) => i) as r (r)}<option value={r}>{r === d.maxRank ? `${r} (max)` : r}</option>{/each}
                </select>
              </label>
            {/if}
            {#if d.subtypes?.length}
              <label><span class="register">Variant</span>
                <select bind:value={d.subtype} onchange={() => mkt.retarget()}>{#each d.subtypes as st (st)}<option value={st}>{st}</option>{/each}</select>
              </label>
            {/if}
            {#if merging && room === 0 && existing}
              <div class="static"><span class="register">Listed</span><strong>{existing.quantity}</strong></div>
            {:else}
              <label><span class="register">{merging ? "Add" : "Quantity"}</span>
                <input type="number" min={merging ? 0 : 1} max={MAX_QTY} step="1" bind:value={d.quantity} onkeydown={enter} onwheel={(e) => e.currentTarget.blur()} title={merging ? "How many more copies to add to your listing (0 changes only its price)" : "How many copies to list: a whole number"} />
              </label>
            {/if}
            <label><span class="register">Price each</span>
              <span class="pricebox"><input class="price" type="number" min="1" max={MAX_PLAT} step="1" title="Platinum for each copy: a whole number" bind:value={d.platinum} bind:this={priceInput} onkeydown={enter} onwheel={(e) => e.currentTarget.blur()} placeholder={d.priced || bookFailed ? "your price" : "…"} /><GameIcon name="platinum" size={14} /></span>
            </label>
          </div>

          <div class="facts small">
            {#if bookFailed}
              <span class="warn">Couldn't read the order book: set the price yourself.</span>
            {:else if !d.priced}
              <span class="dim">Reading the order book…</span>
            {:else if d.inGame}
              <span>{merging ? "Cheapest seller in game" : "Matched to the cheapest seller in game"}: <P v={d.ladder[0]} />{#if d.ladder.length > 1}<span class="dim">{" · "}then {d.ladder.slice(1, 4).map((x) => `${x}p`).join(", ")}</span>{/if}</span>
            {:else}
              <span class="dim">Nobody is selling this in game right now: set the price yourself.</span>
            {/if}
            {#if median != null}<span class="dim" title={item ? dailyPriceTitle(model, item.name) : undefined}>Daily price <P v={median} dim /></span>{/if}
            {#if d.available != null}<span class="dim spare">{spareLine(d.available, d.spareWhy ?? null, merging, now)}</span>{/if}
          </div>

          {#if badNumber}<p class="err small">{badNumber}</p>
          {:else if overCap}<p class="err small">{overCap}</p>
          {:else if noneHere}<p class="err small">You hold none at this {d.maxRank != null ? "rank" : "variant"}: pick one you have.</p>
          {:else if oversell}<p class="err small">You hold {heldHere} at this {d.maxRank != null ? "rank" : "variant"}{merging && existing ? `, ${existing.quantity} listed already` : ""}: you can't list more than that.</p>
          {:else if tooMany && d.available != null && room != null}<p class="warn small">{tooManyLine({ available: d.available, room, quantity: d.quantity, merging, existingQty: existing?.quantity ?? null, now })}</p>{/if}
          {#if repriceOnly && existing}<p class="small dim">{now?.used && !now.spare ? "None you hold can be traded: if you haven't sold it, take the listing down on Orders." : room === 0 ? `All you can spare is listed already (${existing.quantity} at ${existing.platinum}p).` : room != null ? `No copies added (you could add ${room} more).` : "No copies added."} This only changes the price{hiddenListing ? ": the listing stays hidden" : ""}.</p>
          {:else if hiddenListing}<p class="small dim">Your listing is hidden, and stays hidden with these added: show it on Orders when buyers should see it.</p>{/if}
          {#if underMinimum}<p class="err small">Under your {minimum}p {minimumWords} (Sell spares): MyOrbiter never lists under it. <button type="button" class="link" title="Ask {minimum}p, the minimum" onclick={() => { if (d && minimum != null) d.platinum = minimum; }}>Ask {minimum}p</button></p>
          {:else if underFloor && market}<p class="warn small">Under the {floor}p floor Orders keeps it at (Floor on Orders, minimums on Sell spares, its ducats or crack value, or a share of the market value): it goes up at {d.platinum}p, and {reprice} {#if raised}raises it toward {floor}p when it next reprices, not now{:else}leaves it there: {floor}p is within {BAND_WORDS} of {d.platinum}p, too small a change to send{/if}.</p>
          {:else if low}<p class="warn small">Under half the daily price. Check the price before listing.</p>{/if}
          {#if onGuess && market && !underMinimum && !(underFloor && raised)}<p class="warn small">{guessFloorWords(onGuess.guess, onGuess.floor, onGuess.price, reprice, onGuess.to)}.</p>{/if}
          {#if opened}<p class="warn small opened">{crackFigures(opened.c, advice?.squad ?? 1)}: {crackAdvice(merging)}.{#if opened.leans}{" "}{leansWords(opened.leans)}.{/if}</p>
          {:else if crackBeats != null}<p class="warn small">{anRefinement} crack of it is worth {crackBeats.depends ? bothWorths(crackBeats.depends, crackBeats.crack) : `about ${crackBeats.guess?.worth ?? crackBeats.crack}p`}{(advice?.squad ?? 1) > 1 ? " in a radshare" : ""}: {crackBeats.depends ? `whether cracking beats selling at ${d.platinum}p ${dependsWords(crackBeats.depends)}` : `cracking beats selling at ${d.platinum}p`}.{#if crackGuess}{" "}{leansWords(crackGuess)}.{/if}</p>{/if}
          {#if ducats}<p class="warn small">Worth more as ducats: {ducats.n} ducats are about {ducats.worth}p to you (your rate, on Prime parts). Sell spares keeps it off the market.</p>{/if}
          {#if unchecked && !repriceOnly}<p class="warn small unchecked">{KEEP_UNCHECKED_WARNING}</p>{/if}
          {#if oldRank}<p class="warn small old-rank" role="status">{oldRank}</p>{/if}
          {#if cantTell && !neverSold}<p class="warn small cant-tell">{cantTell}</p>{/if}
          {#if neverSold && never && !repriceOnly}
            <!-- Across a set, the line and the button name the entry Sell again takes off: the part (or set) on the list, not this one. -->
            {#if never.self}<p class="warn small never">On your never-sell list (Sell spares), so MyOrbiter won't list it. <button type="button" class="link" title="{sellAgainTakes(never, d.name)}: it can be listed here, and Sell spares lists it again when it's spare" onclick={(e) => { pulse(e.currentTarget.parentElement!); sellAgain(); }}>Sell again</button></p>
            {:else}<p class="warn small never">{neverWhy(never)}, so MyOrbiter won't list it. <button type="button" class="link" title="{sellAgainTakes(never, d.name)}: then it can be listed here" onclick={(e) => { pulse(e.currentTarget.parentElement!); sellAgain(); }}>Sell again</button> takes {neverNames(never)} off the list.</p>{/if}
          {/if}

          {#if existing}
            <label class="merge small">
              <input type="checkbox" bind:checked={d.addToExisting} />
              Add to your {existing.visible ? "" : "hidden "}listing ({existing.quantity} at {existing.platinum}p) instead of making a second one{add ? addNote(add) : ""}
            </label>
          {/if}
          {#if mkt.draftError && !bookFailed}<p class="err small">{mkt.draftError}</p>{/if}

          {#if !merging}<p class="dim small foot">Once it's listed, buyers message you in the game. You trade there, and they pay you in platinum.</p>{/if}
          {#if asking && held}<p class="warn small" role="note">{unreadListingWords(held)} Send it anyway?</p>{/if}
          <div class="row end">
            {#if asking}
              <button type="button" class="danger" disabled={!ready} title="Send it to warframe.market, though your saved never-sell list and lowest prices couldn't be read" onclick={goAhead}>{sendLabel} anyway</button>
              <button type="button" title="Nothing is sent: the form stays open" onclick={dontSend} onkeydown={(e) => { if (e.key === "Escape") { e.stopPropagation(); dontSend(e); } }} use:focusIt>Don't send</button>
            {:else}
              <button onclick={() => mkt.closeDraft()}>Cancel</button>
              <ProgressButton tone="gold" class="send" busy={mkt.op === "Listing"} label={sendLabel} working={repriceOnly ? "Setting…" : merging ? "Adding…" : "Listing…"}
                title={repriceOnly ? `Change your listing's price on warframe.market${hiddenListing ? " (it stays hidden)" : ""}` : merging ? `Add these to your listing on warframe.market${hiddenListing ? " (it stays hidden)" : ""}` : "Put it up for sale on warframe.market"} disabled={!ready} onclick={press} />
            {/if}
          </div>
        {/if}
      {/if}
    </div>
  </div>
{/if}

<style>
  .scrim { position: fixed; inset: 0; z-index: 50; background: rgb(6 7 9 / 72%); display: grid; place-items: center; padding: 1rem; }
  .dialog { clip-path: var(--cut); width: min(34rem, 100%); max-height: calc(100vh - 2rem); overflow: auto; background: var(--plate); border: 1px solid var(--rule-bright); padding: 1.3rem 1.5rem 1.1rem; display: grid; gap: .9rem; box-shadow: 0 1.5rem 4rem rgb(0 0 0 / 50%); }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 1rem; color: var(--gold); }
  .fields { display: flex; flex-wrap: wrap; gap: .8rem; }
  .fields label { display: grid; gap: .3rem; }
  .fields input { width: 6.5rem; text-align: right; }
  .fields input.price { width: 8rem; }
  /* A field, not a button: the hint in plain lower case, platinum's mark beside the box. */
  .fields input.price::placeholder { font-family: inherit; font-size: .85rem; letter-spacing: 0; text-transform: none; font-style: italic; }
  .pricebox { display: inline-flex; align-items: center; gap: .4rem; }
  .static { display: grid; gap: .3rem; }
  .static strong { font-family: var(--face-mark); font-size: 1.5rem; line-height: 1.4; }
  .facts { display: flex; flex-wrap: wrap; gap: .3rem 1.1rem; color: var(--platinum-dim); }
  .row { display: flex; gap: .6rem; align-items: center; }
  .end button { padding: .65rem 1rem; }
  .end { justify-content: flex-end; }
  .merge { display: flex; gap: .5rem; align-items: center; color: var(--platinum); }
  .warn { color: var(--alert); margin: 0; }
  .warn::before { content: "! "; font-weight: 700; }
  .err { color: var(--oxblood); margin: 0; }
  .foot { margin: 0; }
  .done { margin: 0; color: var(--verdigris); }
</style>
