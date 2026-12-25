<script lang="ts">
  // +rep for a trade partner, from your warframe.market account: their market name is their
  // in-game name. Reputation there is a positive review, one per player, with your message
  // (Settings, Trades). If it can't be given here, their profile is a click away.
  import { openUrl } from "../links.svelte";
  import ProgressButton from "./ProgressButton.svelte";
  import { profileUrl } from "../backend";
  import { mkt } from "../marketStore.svelte";
  import { giveWhileOpen } from "../core/saleNotice";

  // label: the button's words ("+rep" where the partner is named beside it). named: "+rep Bob", on a
  // notification; the name keeps its case (warframe.market names are case-sensitive), unlike the
  // register-type button around it.
  // open: whether the offer is still open at a time (its window); asked at the click, and again with
  // the time the give leaves, so a click after the window ended gives nothing.
  // ongiven: records the give; taken at the click, so a parent hands it bound to its trade's key
  // (a closure that reads the offer when called would read it after warframe.market answered).
  // onreported: records that the review there is a report (left as it is), taken at the click the same way.
  let { partner, text, given = false, ongiven, onreported, label = "+rep", named = false, open = () => true }: { partner: string; text: string; given?: boolean; ongiven?: () => void; onreported?: () => void; label?: string; named?: boolean; open?: (now: number) => boolean } = $props();

  let busy = $state(false);
  let error = $state<string | null>(null);
  let reported = $state(false);
  const known = $derived(mkt.users[partner.toLowerCase()]);

  // A click: the give is the clicked offer's. Its window is asked now, and the partner, the words and
  // the record are taken now, since the offer can change while the give is on its way (its window
  // ends, or a newer trade lands: the strip then draws a fresh button for that trade, and this one's
  // give still ends for its own). giveAs's parameters stand for the props from here on.
  function give() {
    if (!open(Date.now())) return; // its window is over: nothing given
    void giveAs(partner, text, open, ongiven, onreported);
  }
  async function giveAs(partner: string, text: string, open: (now: number) => boolean, done: (() => void) | undefined, report: (() => void) | undefined) {
    busy = true;
    error = null;
    try {
      // No account under that name: nothing to give it to.
      if (!(await mkt.user(partner))) return;
      const r = await giveWhileOpen(open, Date.now, () => mkt.giveRep(partner, text));
      // Its window ended: nothing given (the offer goes on the page's next tick).
      if (r === undefined) return;
      if (r === "reported") {
        reported = true;
        report?.();
      } else done?.();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }
  /** The reason, short enough to sit beside the button (the whole of it is in the tooltip). */
  const why = $derived(error ? error.replace(/[:;(].*$/, "").trim() : null);
  // Their profile: looked up, then opened ("Opening…" on its button meanwhile).
  let opening = $state(false);
  async function profile() {
    opening = true;
    try {
      const u = await mkt.user(partner).catch(() => null);
      await openUrl(u ? profileUrl(u) : `https://warframe.market/profile/${encodeURIComponent(partner)}`);
    } finally {
      opening = false;
    }
  }
</script>

{#if known === null}
  <span class="note" title="Nobody on warframe.market goes by {partner}">Not on warframe.market</span>
{:else if given}
  <span class="note done" title="{partner} has your +rep on warframe.market">+rep given ✓</span>
{:else if reported}
  <span class="note" title="Your review of {partner} on warframe.market is a report: left as it is">You reported them</span>
{:else}
  <span class="rep">
    <button class="link" disabled={busy || !mkt.linked} title={!mkt.linked ? "Sign in to warframe.market on Orders first" : error ? `Couldn't give +rep: ${error}` : `Give ${partner} +rep on warframe.market, with "${text}"${known ? ` (they have ${known.reputation})` : ""}`} onclick={give}>{#if busy}Giving…{:else if error}Try again{:else}{label}{#if named}&nbsp;<span class="who">{partner}</span>{/if}{/if}</button>
    {#if why}<span class="why" role="status" title={error}>{why}</span>{/if}
    {#if error || !mkt.linked}<ProgressButton variant="icon" icon="external" tone="quiet" size={12} label="Their profile" title={error ?? "Their warframe.market profile, to give +rep there"} working="Opening…" busy={opening} onclick={profile} />{/if}
  </span>
{/if}

<style>
  .rep { display: inline-flex; align-items: center; gap: .5rem; white-space: nowrap; }
  .rep :global(.ib) { --ib: 24px; }
  .who { text-transform: none; letter-spacing: .02em; }
  .note { font-family: var(--face-register); font-size: .72rem; letter-spacing: .1em; text-transform: uppercase; color: var(--platinum-deep); white-space: nowrap; }
  .done { color: var(--verdigris); }
  /* Why +rep didn't go through: in oxblood beside the button. */
  .why { font-size: .74rem; color: var(--oxblood); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 22rem; }
</style>
