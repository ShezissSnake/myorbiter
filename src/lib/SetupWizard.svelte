<script lang="ts">
  // The setup (core/setupWizard.ts): four steps, each skippable, over MyOrbiter. On a new install's
  // first start it follows the first start's question (FirstRun.svelte, its step 1); from Settings,
  // Run setup again, it starts at step 1. Every control here is the setting itself, with the words
  // Settings and Orders give it, changed only by a click on it: nothing is chosen for the player,
  // no automatic action is turned on, and the one thing it sends to warframe.market is the sign-in
  // the player asks for (the same one as Orders'). Esc, or Close, leaves it as it stands.
  import { scrim } from "./ui/scrim";
  import { trap } from "./ui/trap";
  import { opens, shade } from "./motion";
  import Switch from "./ui/Switch.svelte";
  import Seg from "./ui/Seg.svelte";
  import HelpMark from "./ui/HelpMark.svelte";
  import FullMode from "./FullMode.svelte";
  import Opening from "./ui/Opening.svelte";
  import { links, openUrl } from "./links.svelte";
  import { ts } from "./tennoscopeStore.svelte";
  import { absentWords, copyAbsent } from "./core/tsMissing";
  import { mkt } from "./marketStore.svelte";
  import { updates } from "./updates.svelte";
  import { PLATFORM_LABEL, settingsNotRead, type Settings } from "./backend";
  import { CHANNELS } from "./core/updates";
  import { AUTO_CHECK_LINE, AUTO_REP_LINE, AUTO_REP_SHORT, AUTO_TRADES_LINE, AUTO_TRADES_SHORT, LAST_COPY_LINE, autoApplyLine, autoApplyShort, autoCheckShort, lastCopyShort } from "./core/automation";
  import { heldPricesWords } from "./core/bulk";
  import { DESKTOP_LABEL, TOASTS_LABEL, desktopLine, toastsLine } from "./notices";
  import { systemOf } from "./core/gettingIn";
  import { hideMinutesOf } from "./core/lastCopy";
  import { ACCOUNT_LINE, FINISH_LATER_LINE, LAUNCH_LINE, MARKET_LINE, MARKET_SITE, defaultsTitle, offSaid, STEP_TITLE, autoIntro, AUTO_LATER_LINE, autoOffered, autoOn, marketTitles, signInState, nextOf, prevOf, setAuto, stepWords, switchedOffBy, useDefaults, type AutoKey, type WizardStep } from "./core/setupWizard";

  let {
    settings = $bindable(),
    from = "access",
    rerun = false,
    console = false,
    mac = false,
    onclose,
    onswitchedoff = () => {},
  }: { settings: Settings; from?: WizardStep; rerun?: boolean; console?: boolean; mac?: boolean; onclose: () => void; onswitchedoff?: (off: AutoKey[]) => void } = $props();
  /** Apply automatically only checks at this start: the saved settings weren't read (marketStore › reprice). */
  const held = $derived.by(() => (void settings, settingsNotRead()));

  // svelte-ignore state_referenced_locally
  let step = $state<WizardStep>(from);
  /** No TennoScope here: a console player, or macOS. */
  const noTennoScope = $derived(console || mac);
  /** The copy inside MyOrbiter is known missing: said instead of "nothing to download or install". */
  const absent = $derived(copyAbsent(ts.status));
  /** The step before, within this run: a first start that began at the question has none before step 2. */
  const back = $derived(step === from && !rerun ? null : prevOf(step));
  const next = $derived(nextOf(step));

  function go(to: WizardStep | null) {
    if (to) step = to;
    else onclose();
  }
  /** On a run again, what Use defaults on step 3 switched off, said on step 4 while it stays off: the app's pop-up of it waits behind the setup's shade. */
  let saidOff = $state<AutoKey[]>([]);
  const said = $derived(offSaid(saidOff, settings.market));
  function defaults() {
    // On a run again from Settings, what was on before the setup: said here, and logged and kept under the bell once it is off.
    if (step === "auto") saidOff = rerun ? switchedOffBy(step, settings.market) : [];
    const off = switchedOffBy(step, settings.market);
    useDefaults(step, settings.market);
    if (rerun && off.length) onswitchedoff(off);
    go(next);
  }

  // Step 2: the same sign-in as Orders' (mkt.signIn, mkt.useToken), the password kept only until
  // it is sent.
  let how = $state<"password" | "token">("password");
  let email = $state("");
  let password = $state("");
  let token = $state("");
  const signError = $derived(mkt.errorOf(how === "password" ? "Signing in" : "Checking token"));
  /** A sign-in kept from before, read from the keyring at start: until then, no form to sign in again over it. */
  const known = $derived(mkt.account != null || !!mkt.error);
  /** The sign-in as it stands, for step 2's tooltips: only with none is it said that none is sent. */
  const signIn = $derived(signInState({ known, linked: mkt.linked, kept: !!mkt.account?.linked, sending: mkt.op === "Signing in" || mkt.op === "Checking token" }));
  const titles = $derived(marketTitles(signIn));

  /** Step 3's switches: offered with a sign-in to act with, or while one is on. */
  const offered = $derived(autoOffered(signIn, settings.market));
  /** Offered since step 3 was opened: switching the last one off doesn't take the switches away. */
  let keptOffered = $state(false);
  $effect(() => {
    if (step !== "auto") keptOffered = false;
    else if (offered) keptOffered = true;
  });

  /** The forward button's words: Later until signed in on step 2, Done on the last. */
  const forward = $derived(step === "market" && !mkt.linked ? "Later" : next ? "Next" : "Done");

  const autoTitle = { autoCheck: AUTO_CHECK_LINE, autoTrades: AUTO_TRADES_LINE, autoRep: AUTO_REP_LINE };
</script>

<div class="scrim" use:scrim in:shade|global out:shade|global>
  <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="setup-title" tabindex="-1" in:opens|global={{ fade: false }} out:opens|global={{ fade: false }} use:trap={{ onescape: onclose }}>
    <header>
      <span class="register kicker">{rerun ? "Setup" : "First start"} · {stepWords(step)}</span>
      <h2 class="mark" id="setup-title">{STEP_TITLE[step]}</h2>
      <span class="ends">
        <button type="button" class="link quiet" data-field="setup.close" title="Close the setup (Esc): everything stays as it is now. Settings, Run setup again opens it later" onclick={onclose}>Close</button>
        {#if step === "access"}<HelpMark part="setup-wizard.access" />{:else if step === "market"}<HelpMark part="setup-wizard.market" />{:else if step === "auto"}<HelpMark part="setup-wizard.auto" />{:else}<HelpMark part="setup-wizard.basics" />{/if}
      </span>
    </header>

    {#if step === "access"}
      {#if console}
        <p class="prose">You play on {PLATFORM_LABEL[settings.market.platform]}. TennoScope, which reads your inventory, only reads Warframe on a PC, so MyOrbiter works here without it: your warframe.market listings and sales, prices, fissures, Baro and Varzia, the world's clocks and the riven finder. Where you play is in Settings, Platform.</p>
      {:else if mac}
        <p class="prose">TennoScope, which reads your inventory from the game, doesn't run on macOS, so MyOrbiter works here without it: your warframe.market listings and sales, prices, fissures, Baro and Varzia, the world's clocks and the riven finder.</p>
      {:else}
        <p class="prose">{#if absent}{absentWords(absent)} The TennoScope panel says how to get it back.{:else}TennoScope comes inside MyOrbiter: there is nothing to download or install.{/if} It reads the game for MyOrbiter. In Overlay mode it reads the reward screen and the game's log; in Full mode it also reads your inventory, for what your things are worth, your mastery, your Foundry and the spares to sell.</p>
        <FullMode />
        {#if !settings.tennoscope.launch}<p class="dim small">Start TennoScope with MyOrbiter is off (the last step), so TennoScope runs only when you start it yourself.</p>{/if}
      {/if}
    {:else if step === "market"}
      <p class="prose">{#if !mkt.linked}{MARKET_LINE}{" "}{/if}{ACCOUNT_LINE}</p>
      {#if mkt.linked}
        <p class="prose">Signed in as <strong>{mkt.me?.ingameName ?? "?"}</strong>. Signing out is on Orders.</p>
      {:else if mkt.account?.linked}
        <p class="prose">A sign-in kept from before is here; warframe.market hasn't answered for it yet. Orders says how it stands.</p>
      {:else if !known}
        <p class="dim small" role="status">Looking for a sign-in kept from before…</p>
      {:else}
        <p class="prose small">{console ? "MyOrbiter signs in to warframe.market itself." : "MyOrbiter keeps its own sign-in, separate from TennoScope's."} The token goes into your system keyring; the password is sent to warframe.market once and never stored. The same sign-in is on Orders, any time. No account yet? <button type="button" class="link" title="Open warframe.market in your browser, where an account is made" aria-busy={links.isOpening(MARKET_SITE)} onclick={() => openUrl(MARKET_SITE)}><Opening url={MARKET_SITE}>Make one on warframe.market ↗</Opening></button></p>
        {#if how === "password"}
          <form class="row" onsubmit={(e) => { e.preventDefault(); mkt.signIn(email, password).then(() => (password = "")); }}>
            <input type="email" placeholder="Email" aria-label="warframe.market email" bind:value={email} autocomplete="username" />
            <input type="password" placeholder="Password" aria-label="warframe.market password" bind:value={password} autocomplete="current-password" />
            <button class="stamp" disabled={!email || !password || !!mkt.busy}>{mkt.busy ?? "Sign in"}</button>
          </form>
        {:else}
          <form class="row" onsubmit={(e) => { e.preventDefault(); mkt.useToken(token).then(() => (token = "")); }}>
            <input class="wide" type="password" placeholder="JWT token from a signed-in browser" aria-label="warframe.market token" bind:value={token} />
            <button class="stamp" disabled={!token || !!mkt.busy}>{mkt.busy ?? "Use token"}</button>
          </form>
          <p class="dim small">In a browser signed in to warframe.market: developer tools → Storage → Cookies → copy the value of <code>JWT</code>.</p>
        {/if}
        <p class="dim small"><button type="button" class="link" data-field="setup.sign-in-how" title={how === "password" ? "Sign in with the token of a browser already signed in to warframe.market" : "Back to the email and password"} onclick={() => (how = how === "password" ? "token" : "password")}>{how === "password" ? "Paste a token instead" : "Use email and password instead"}</button></p>
        {#if signError}<p class="small err" role="status">{signError}</p>{/if}
      {/if}
    {:else if step === "auto"}
      {#if offered || keptOffered}
        <p class="prose">{autoIntro(console, held != null)}</p>
        {#if !noTennoScope}{#if !rerun}<p class="dim small">{FINISH_LATER_LINE}</p>{/if}{/if}
        <div class="switches">
          <Switch name="setup.auto-check" title={autoTitle.autoCheck} bind:on={() => autoOn(settings.market, "autoCheck"), (v) => setAuto(settings.market, "autoCheck", v)} label="Check my prices on a timer (Check automatically)">{autoCheckShort(settings.market.every)}</Switch>
          <Switch name="setup.auto-reprice" title={held ? heldPricesWords(held, settings.market.auto) : autoApplyLine(console)} bind:on={() => autoOn(settings.market, "auto"), (v) => setAuto(settings.market, "auto", v)} label="Change my prices on warframe.market by itself (Apply automatically)">{#if held}Off unless you turn it on. {heldPricesWords(held, settings.market.auto)}.{:else}{autoApplyShort(console)}{/if}</Switch>
          {#if !console}
            <Switch name="setup.auto-trades" title={autoTitle.autoTrades} bind:on={() => autoOn(settings.market, "autoTrades"), (v) => setAuto(settings.market, "autoTrades", v)} label="Mark sales sold from the game">{AUTO_TRADES_SHORT}</Switch>
            <Switch name="setup.auto-rep" title={autoTitle.autoRep} bind:on={() => autoOn(settings.market, "autoRep"), (v) => setAuto(settings.market, "autoRep", v)} label="Give +rep by itself after a trade">{AUTO_REP_SHORT}</Switch>
            <Switch name="setup.hide-last-copies" title={`Off unless you turn it on. ${LAST_COPY_LINE.replace("after the time below", `after ${hideMinutesOf(settings.market.lastCopy.minutes)} min (Settings, Trades)`)}`} bind:on={() => autoOn(settings.market, "lastCopy"), (v) => setAuto(settings.market, "lastCopy", v)} label="Hide last copies when a private chat opens">{lastCopyShort(hideMinutesOf(settings.market.lastCopy.minutes))}</Switch>
          {/if}
        </div>
      {:else}
        <p class="prose" data-field="setup.auto-later">{AUTO_LATER_LINE}</p>
      {/if}
    {:else}
      {#if said}<p class="prose small" role="status" data-field="setup.switched-off">{said}</p>{/if}
      <div class="field">
        <Seg label="Update channel" value={settings.updates.channel} options={CHANNELS.map((c) => ({ ...c }))} manual onchange={(c) => updates.setChannel(c)} />
        <p class="dim small">{CHANNELS.find((c) => c.v === settings.updates.channel)?.title}. {updates.unsettled ?? "MyOrbiter looks for a newer build when it starts and every 6 hours, and installs nothing without your click."} The rest is in Settings, Updates.</p>
      </div>
      <div class="switches">
        <Switch name="setup.toasts" bind:on={settings.notifyOptions.toasts} label={TOASTS_LABEL}>{toastsLine(console)}</Switch>
        <Switch name="setup.desktop" bind:on={settings.notifyOptions.desktop} label={DESKTOP_LABEL}>{desktopLine(console, systemOf(navigator.userAgent))}</Switch>
        {#if !noTennoScope}<Switch name="setup.tennoscope-launch" bind:on={settings.tennoscope.launch} label="Start TennoScope with MyOrbiter">{LAUNCH_LINE}</Switch>{/if}
      </div>
      <p class="dim small">Which kinds of notification you get is in Settings, Notifications.</p>
    {/if}

    <footer>
      <button type="button" class="link quiet" data-field="setup.defaults" title={step === "market" ? titles.defaults : defaultsTitle(step, noTennoScope, !!absent)} onclick={defaults}>Use defaults</button>
      <span class="grow"></span>
      {#if back}<button type="button" data-field="setup.back-step" onclick={() => go(back)}>Back</button>{/if}
      <button type="button" class="stamp" class:gold={!next} data-field="setup.next" title={step === "market" ? titles.next : next ? "Keep this step as it is and go on" : "Finish the setup"} onclick={() => go(next)}>{forward}</button>
    </footer>
  </div>
</div>

<style>
  .scrim { position: fixed; inset: 0; z-index: 50; background: rgb(6 7 9 / 72%); display: grid; place-items: center; padding: 1rem; }
  .dialog { clip-path: var(--cut); width: min(42rem, 100%); max-height: calc(100vh - 2rem); overflow: auto; background: var(--plate); border: 1px solid var(--rule-bright); box-shadow: 0 1.5rem 4rem rgb(0 0 0 / 50%), inset 3px 0 0 var(--gold-dim); padding: 1.3rem 1.5rem 1.1rem; display: grid; gap: .9rem; outline: none; }
  header { display: grid; gap: .3rem; position: relative; padding-right: 6rem; }
  /* Close and the step's "?" at the top right. */
  .ends { position: absolute; top: 0; right: 0; display: flex; gap: .5rem; align-items: center; }
  .kicker { color: var(--gold); }
  h2 { font-size: 1.7rem; margin: 0; }
  p { margin: 0; }
  .switches { display: grid; gap: .9rem; }
  .field { display: grid; gap: .4rem; }
  .row { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
  .row input { flex: 1 1 12rem; min-width: 0; }
  .row input.wide { flex-basis: 20rem; }
  .dim { color: var(--platinum-deep); }
  .small { font-size: .8rem; }
  .err { color: var(--oxblood); }
  footer { display: flex; flex-wrap: wrap; gap: .7rem; align-items: center; padding-top: .3rem; }
  .grow { flex: 1; }
</style>
