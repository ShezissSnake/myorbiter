<script lang="ts">
  import { PLATFORM_LABEL, logFolders, onWindows, openLogFolder, settingsNotRead, type Platform, type Settings } from "./backend";
  import wordmark from "../../src-tauri/icons/wordmark.svg?url";
  import { ts } from "./tennoscopeStore.svelte";
  import { refocus } from "./ui/refocus";
  import { bugReport } from "./bugReport.svelte";
  import Sheet from "./ui/Sheet.svelte";
  import HelpMark from "./ui/HelpMark.svelte";
  import Switch from "./ui/Switch.svelte";
  import Chip from "./ui/Chip.svelte";
  import { grouped, movePage, moveSection, orderPages, pagesFor } from "./pages";
  import Icon from "./ui/Icon.svelte";
  import { flip, pulse, reveal } from "./motion";
  import WeightSliders from "./ui/WeightSliders.svelte";
  import { missingPath } from "./core/tsMissing";
  import { NOX_SETTING } from "./core/builds/noxsframe";
  import { BAND_WORDS, DRIFT, GREY_AREA, every } from "./core/drift";
  import { heldPricesWords } from "./core/bulk";
  import { AUTO_REP_LINE, AUTO_TRADES_LINE, LAST_COPY_LINE } from "./core/automation";
  import { everyWords } from "./core/schedule";
  import { AUTO_LIMITS, AUTO_LIMITS_CONSOLE, CRACK_FLOOR_UNLESS } from "./core/approved";
  import FullMode from "./FullMode.svelte";
  import Seg from "./ui/Seg.svelte";
  import ProgressButton from "./ui/ProgressButton.svelte";
  import { Jobs } from "./job.svelte";
  import { links, openUrl } from "./links.svelte";
  import Opening from "./ui/Opening.svelte";
  import { updates } from "./updates.svelte";
  import { ABOUT_FILES, ABOUT_LICENCE, ABOUT_UNOFFICIAL, ABOUT_WARRANTY } from "./core/about";
  import { CHANNELS, CHANNEL_LABEL, REPO_URL, followSwitchWords, installChecks, installInstalls, installNote, noteLines, releasePage, versionLine } from "./core/updates";
  import RenderingSetting from "./ui/RenderingSetting.svelte";
  import TimingSetting from "./ui/TimingSetting.svelte";
  import DeveloperOptions from "./ui/DeveloperOptions.svelte";
  import { MAX_HIDE_MINUTES } from "./core/lastCopy";
  import { keepWhile } from "./pane.svelte";
  import NoticeChoices from "./NoticeChoices.svelte";
  import type { NoticeOutcome } from "./notices";
  import { errorText } from "./core/errorText";
  import { LAUNCH_LINE } from "./core/setupWizard";

  let {
    open = $bindable(),
    settings = $bindable(),
    defaultDir,
    eeFound,
    onpaths,
    test,
    rivenKeyError = null,
    focus = $bindable(null),
    ongo = () => {},
    onsetup = () => {},
  }: { open: boolean; settings: Settings; defaultDir: string; eeFound: string | null; onpaths: () => void; test: () => Promise<NoticeOutcome>; rivenKeyError?: string | null; focus?: string | null; ongo?: (to: string) => void; onsetup?: () => void } = $props();
  /** Apply automatically only checks at this start: the saved settings weren't read (marketStore › reprice). */
  const held = $derived.by(() => (void settings, settingsNotRead()));

  /**
   * Settings comes in two tabs: everything else, and Notifications (a switch for every kind and how
   * they reach you), which has room of its own for its twenty switches. Kept while the panel is
   * closed; a link to a section opens the tab it is on (`focus`).
   */
  let tab = $state<"general" | "notifications">("general");
  let tabsEl = $state<HTMLElement>();

  // The panel is built before it's first opened and kept when closed: TennoScope's status, read
  // again every 15 s, reaches it only while it's open (opening shows the current one).
  const tsStatus = $derived.by(keepWhile(() => open, () => ts.status));
  /** Where the TennoScope inside MyOrbiter should be, when it is gone (core/tsMissing.ts). */
  const tsMissing = $derived(missingPath(tsStatus));

  // Show me (What's New), an update's Settings and a link notice's Logs open the panel at a
  // section: scrolled to and ringed briefly. Clearing `focus` runs this effect again, so the timer
  // isn't its cleanup (that would cancel the scroll at once); a newer section replaces it.
  let focusTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    if (!open || !focus) return;
    const id = focus;
    focus = null;
    tab = id === "notifications" ? "notifications" : "general";
    clearTimeout(focusTimer);
    focusTimer = setTimeout(() => {
      // The Notifications tab is a whole tab: shown from its top, the tabs in view, nothing ringed.
      if (id === "notifications") return tabsEl?.scrollIntoView({ block: "start", behavior: "smooth" });
      const el = document.getElementById(`settings-${id}`);
      if (!el) return;
      el.scrollIntoView({ block: "start", behavior: "smooth" });
      pulse(el);
    }, 260);
  });

  // How MyOrbiter is made, under its version. The repository's own root isn't among the sites the
  // app may open (core/links.ts), so the words link its front page, the README on main.
  const SOURCE_PAGE = `${REPO_URL}/blob/main/README.md`;

  // Updates: this copy's version and channel, and what the chosen channel offers.
  const info = $derived(updates.info);
  const checks = $derived(!!info && installChecks(info.install));
  const installs = $derived(!!info && installInstalls(info.install));
  const offer = $derived(updates.offer);
  /** The chosen channel has no build: said, with the nearest one that has, to switch to by a click. */
  const empty = $derived(updates.empty);
  /** Ages "Last checked" while the panel is open. */
  let now = $state(Date.now());
  $effect(() => {
    if (!open) return;
    now = Date.now();
    const t = setInterval(() => (now = Date.now()), 30_000);
    return () => clearInterval(t);
  });

  /** The log folders, looked up again each time the panel opens (TennoScope may have written its first log since): updated in place, so the buttons aren't built again. */
  let folders = $state<{ myorbiter: string | null; tennoscope: string | null } | null>(null);
  $effect(() => {
    if (!open) return;
    const dir = settings.dataDir;
    let live = true;
    logFolders(dir).then((f) => live && (folders = f), () => {});
    return () => (live = false);
  });
  /** Open a log folder: "Opened", or why not, on the button itself. */
  const logJobs = new Jobs();
  const openLogs = (which: "myorbiter" | "tennoscope") =>
    logJobs.get(which).run(async () => {
      await openLogFolder(which);
      return "Opened";
    });
  // Paths are edited as drafts and applied together, because changing them reloads everything.
  let dataDir = $state("");
  let eeLog = $state("");
  // Follow the saved values (when settings load or are applied). Closing the panel keeps an
  // unsaved edit, so it's still there, with Apply, when the panel opens again.
  // The program is kept by MyOrbiter itself (not in these settings) and chosen only in the native
  // file dialog it opens, which takes only a file named like TennoScope: the page can't name one.
  let tsError = $state<string | null>(null);
  let choosing = $state(false);
  async function chooseProgram() {
    choosing = true;
    try {
      await ts.chooseProgram();
      tsError = null;
      void ts.check();
    } catch (e) {
      tsError = errorText(e);
    } finally {
      choosing = false;
    }
  }
  async function forgetProgram() {
    try {
      await ts.forgetProgram();
      tsError = null;
      void ts.check();
    } catch (e) {
      tsError = errorText(e);
    }
  }
  $effect(() => {
    dataDir = settings.dataDir;
    eeLog = settings.eeLog;
  });
  const dirty = $derived(dataDir.trim() !== settings.dataDir || eeLog.trim() !== settings.eeLog);
  async function apply() {
    settings.dataDir = dataDir.trim();
    settings.eeLog = eeLog.trim();
    onpaths();
  }
  /** A console or phone: only the settings for what works there (no TennoScope, no game log). */
  const onConsole = $derived(settings.market.platform !== "pc");
  // Pages: all of them for where you play, but Home and the Guide, which always stay.
  const all = $derived(orderPages(pagesFor(onConsole), settings.pageOrder));
  const optional = $derived(all.filter((p) => p.id !== "home" && p.id !== "guide"));
  const shown = $derived(all.filter((p) => !settings.pagesHidden.includes(p.id)));
  const groups = $derived(grouped(optional));
  /** A "Hidden for" time typed past the limit is cut to it as it is entered, in the field and in the saved value. */
  function cutHideMinutes(e: Event & { currentTarget: HTMLInputElement }) {
    if (e.currentTarget.valueAsNumber > MAX_HIDE_MINUTES) {
      e.currentTarget.value = String(MAX_HIDE_MINUTES);
      settings.market.lastCopy.minutes = MAX_HIDE_MINUTES;
    }
  }
  function move(id: string, step: -1 | 1) {
    settings.pageOrder = movePage(groups, id, step);
  }
  function moveSec(group: string, step: -1 | 1) {
    settings.pageOrder = moveSection(groups, group, step);
  }
  function togglePage(id: string, on: boolean) {
    settings.pagesHidden = on ? settings.pagesHidden.filter((x) => x !== id) : [...settings.pagesHidden, id];
    if (!on && settings.startPage === id) settings.startPage = "last";
  }
  function revert() {
    dataDir = settings.dataDir;
    eeLog = settings.eeLog;
    tsError = null;
  }
</script>

<Sheet bind:open keep built title="Settings" kicker="MyOrbiter" help="settings">
  <nav class="tabs" aria-label="Parts of Settings" bind:this={tabsEl}>
    <Seg bind:value={tab} options={[{ v: "general", label: "General", title: "Platform, pages, TennoScope, trades, updates and the rest" }, { v: "notifications", label: "Notifications", title: "A switch for every kind of notification, and how they reach you" }]} />
  </nav>
  {#if tab === "notifications"}
    <div id="settings-notifications"><NoticeChoices bind:settings console={onConsole} {open} {test} /></div>
  {:else}
  <section>
    <div class="hmark"><h3 class="register">Platform</h3><HelpMark part="settings.platform" /></div>
    <label class="field" data-field="settings.platform">
      <span class="register">Where you play</span>
      <select value={settings.market.platform} onchange={(e) => { settings.market.platform = e.currentTarget.value as Platform; settings.market.relicPrices = {}; }}>
        {#each Object.entries(PLATFORM_LABEL) as [v, label] (v)}<option value={v}>{label}</option>{/each}
      </select>
    </label>
    <p class="dim small">The warframe.market MyOrbiter reads and lists on. Signing in sets it from your account. Prices count sellers on your platform, and on the others when you and they both have cross-play on (the flag on warframe.market profiles; signed out, yours is assumed on), since Warframe trades across platforms; Switch and the other platforms can't trade platinum with each other. On a console MyOrbiter can't read your game, so it keeps to what works without it: your listings and their prices, sales, the riven finder, fissures and Baro. Everything built on your inventory is PC only.</p>
  </section>

  <section>
    <div class="hmark"><h3 class="register">Pages</h3><HelpMark part="settings.pages" /></div>
    <label class="field" data-field="settings.start-page">
      <span class="register">Open on</span>
      <select bind:value={settings.startPage}>
        <option value="last">The page you left it on</option>
        {#each shown as p (p.id)}<option value={p.id}>{p.label}</option>{/each}
      </select>
    </label>
    <Switch name="settings.details" bind:on={settings.details} label="Show details">
      The sentence under every figure, each page's full description and every table column. Off, pages keep to the essentials and the rest is on hover. “Details on every page”, under a page's Details, is the same switch.
    </Switch>
    <p class="hint">The sidebar as it shows: untick a page to take it out (it still opens from links on other pages, and nothing on it is lost); the arrows move a page within its section, or a whole section. Ctrl+1…9 follow this order. Home stays first and the Guide stays by the gear. What Home itself shows is under the gear on Home.</p>
    <!-- A page or section moved: the others slide into their new places (flip). -->
    {#each groups as g, gi (g.group)}
      <div class="sec" animate:flip>
      <div class="secrow">
        <span class="register">{g.group}</span>
        {#if groups.length > 1}
          <button class="mv" aria-label="Move the {g.group} section up" title="Move the whole section up" disabled={gi === 0} onclick={() => moveSec(g.group, -1)}><Icon name="arrow-right" size={11} /></button>
          <button class="mv down" aria-label="Move the {g.group} section down" title="Move the whole section down" disabled={gi === groups.length - 1} onclick={() => moveSec(g.group, 1)}><Icon name="arrow-right" size={11} /></button>
        {/if}
      </div>
      <ol class="pagelist">
        {#each g.pages as p, i (p.id)}
          <li class:out={settings.pagesHidden.includes(p.id)} animate:flip>
            <Chip on={!settings.pagesHidden.includes(p.id)} label={p.label} title={`${p.hint}. Click to ${settings.pagesHidden.includes(p.id) ? "put it back in" : "take it out of"} the sidebar.`} onchange={(on: boolean) => togglePage(p.id, on)} />
            <button class="mv" aria-label="Move {p.label} up" title="Move up within {g.group}" disabled={i === 0} onclick={() => move(p.id, -1)}><Icon name="arrow-right" size={11} /></button>
            <button class="mv down" aria-label="Move {p.label} down" title="Move down within {g.group}" disabled={i === g.pages.length - 1} onclick={() => move(p.id, 1)}><Icon name="arrow-right" size={11} /></button>
          </li>
        {/each}
      </ol>
      </div>
    {/each}
    {#if settings.pagesHidden.length || settings.pageOrder.length}<div class="row">{#if settings.pagesHidden.length}<button class="link" onclick={() => (settings.pagesHidden = [])}>Show every page</button>{/if}{#if settings.pageOrder.length}<button class="link" onclick={() => (settings.pageOrder = [])}>Back to the usual order</button>{/if}</div>{/if}
  </section>

  {#if !onConsole}
  <section>
    <div class="hmark"><h3 class="register">TennoScope</h3><HelpMark part="settings.tennoscope" /></div>
    <Switch name="settings.tennoscope-launch" bind:on={settings.tennoscope.launch} label="Start TennoScope with MyOrbiter">
      {LAUNCH_LINE}
    </Switch>
    <FullMode kind="switch" />
    <div class="field" role="group" aria-labelledby="ts-program">
      <span class="register" id="ts-program">Program</span>
      <div class="row">
        <span class="path program" title={tsStatus?.custom ?? tsStatus?.binary ?? tsMissing ?? undefined}>{#if tsStatus?.custom}{#if !tsStatus.binary}<span class="dim">Missing:</span> {/if}{tsStatus.custom}{:else if tsStatus?.binary}<span class="dim">Found:</span> {tsStatus.binary}{:else if tsMissing}<span class="dim">Missing:</span> {tsMissing}{:else}<span class="dim">Not found</span>{/if}</span>
        <button type="button" class="stamp" disabled={choosing} title="Pick the TennoScope program in your system's file picker" onclick={chooseProgram}>{choosing ? "Choosing…" : "Choose…"}</button>
        {#if tsStatus?.custom || tsStatus?.custom_dropped}<button type="button" class="stamp" title="Forget the chosen program: MyOrbiter finds TennoScope itself again" onclick={forgetProgram}>Find it</button>{/if}
      </div>
      <span class="hint">Unless you choose one, MyOrbiter finds it: the copy inside MyOrbiter, then (in a development build) one built in MyOrbiter's tennoscope/ folder, then an installed one. Choose opens your system's file picker and takes only a program named tennoscope or tennoscope.exe, or a TennoScope AppImage. MyOrbiter runs the program you choose as TennoScope each time it starts: use only a TennoScope you built or downloaded yourself.</span>
      {#if tsStatus?.custom_dropped && !tsStatus.custom}<span class="hint err">The program you chose couldn't be started when MyOrbiter opened ({tsStatus.custom_dropped}), so MyOrbiter uses the one it finds. Choose it again to use it, or press Find it to keep the one MyOrbiter finds.</span>{/if}
      {#if tsError}<span class="hint err">Not changed: {tsError}</span>{/if}
    </div>
  </section>

  <section>
    <div class="hmark"><h3 class="register">Where things are</h3><HelpMark part="settings.where-things-are" /></div>
    <label class="field" data-field="settings.data-dir">
      <span class="register">TennoScope's data folder</span>
      <input class="path" bind:value={dataDir} title={dataDir || undefined} placeholder={defaultDir ? `Default: ${defaultDir}` : "TennoScope's default"} spellcheck="false" />
      <span class="hint">Read only. Empty uses TennoScope's default.</span>
    </label>
    <label class="field" data-field="settings.ee-log">
      <span class="register">Warframe's EE.log</span>
      <input class="path" bind:value={eeLog} title={eeLog || undefined} placeholder={eeFound ? `Found: ${eeFound}` : onWindows ? "Found in %LOCALAPPDATA%\\Warframe" : "Found in your Steam libraries"} spellcheck="false" />
      <span class="hint">Read only, never written. Empty finds it {onWindows ? "in %LOCALAPPDATA%\\Warframe" : "in your Steam libraries (under the Proton prefix)"}.</span>
    </label>
  </section>

  <section>
    <div class="hmark"><h3 class="register">Fissures</h3><HelpMark part="settings.fissures" /></div>
    <Switch name="settings.jump-to-pick" bind:on={settings.jumpToPick} label="Show Current fissure when the reward screen opens">
      MyOrbiter switches to the reward pick by itself, so it's on screen when you need it.
    </Switch>
    <h4 class="sub">How MyOrbiter picks a reward</h4>
    <p class="hint">How much each counts in the score that picks the card to take (the share is its part of the score). Slide one to 0 to leave it out, say ducats while you farm platinum.</p>
    <WeightSliders bind:weights={settings.pick} />
  </section>

  <section>
    <div class="hmark"><h3 class="register">Overlays</h3><HelpMark part="settings.overlays" /></div>
    <p class="hint">What TennoScope draws over the game. MyOrbiter keeps reading the reward screen with an overlay off, so its pick still shows on Current fissure.</p>
    <Switch name="settings.overlay-reward" bind:on={settings.overlay.reward} label="Fissure reward screen">
      Under each reward card: what it's worth and whether to take it.
    </Switch>
    {#if settings.overlay.reward}
      <div class="shows" role="group" aria-label="What the reward cards show">
        <Chip bind:on={settings.overlay.show.mastered} label="Mastered" title="A green seal by the name when the item it builds is mastered, an empty ring when not" />
        <Chip bind:on={settings.overlay.show.vault} label="Vaulted / Resurgence / Farmable" title="Where it can still be had: only vaulted relics, Prime Resurgence (Varzia) right now, or relics still in the drop tables (Farmable; also for relics only a trader sells)" />
        <Chip bind:on={settings.overlay.show.set} label="Set parts" title="The parts of its set: the ones you hold solid, the rest faint, this card's underlined. A card that finishes a set (a first one, or an extra to sell) is double-framed" />
        <Chip bind:on={settings.overlay.show.plat} label="Plat" title="Its price on warframe.market" />
        <Chip bind:on={settings.overlay.show.ducats} label="Ducats" title="Its ducat value at a Ducat Kiosk" />
        <Chip bind:on={settings.overlay.show.pick} label="MyOrbiter's pick" title="Each card's score, and the card to take outlined in gold" />
      </div>
    {/if}
    <Switch name="settings.overlay-riven" bind:on={settings.overlay.riven} label="Cycling a riven">
      When MyOrbiter reads a riven waiting for keep-or-take (Sync at the cycle screen, or the riven key below): both rolls graded side by side, and which to keep.
    </Switch>
    {#if settings.overlay.riven}
      <label class="field" data-field="settings.riven-key">
        <span class="register">Riven key</span>
        <input type="text" placeholder="None (e.g. Ctrl+Shift+R or F9)" value={settings.overlay.rivenKey} onchange={(e) => (settings.overlay.rivenKey = e.currentTarget.value.trim())} aria-label="Riven key" />
      </label>
      <p class="dim small">Pressed in game at the cycle screen, TennoScope reads your inventory (it needs Full mode) and the two rolls show over the game a few seconds later, no switching windows. On Linux it works while the game has focus; a key another app holds can't be had.{#if rivenKeyError}{" "}<span class="err">Couldn't set it: {rivenKeyError}</span>{/if}</p>
    {/if}
  </section>

  {/if}

  <section id="settings-trades">
    <div class="hmark"><h3 class="register">Trades</h3><HelpMark part="settings.trades" /></div>
    <!-- Every switch that makes MyOrbiter act on warframe.market by itself, the same list as Orders'
         automatic panel. Checking first: the same switch as Check automatically on Orders. -->
    <Switch name="settings.auto-check" bind:on={() => settings.market.autoCheck, (on) => { settings.market.autoCheck = on; if (!on) settings.market.auto = false; }} label="Check my prices on a timer (Check automatically)">
      Off unless you turn it on. While MyOrbiter is open, it reads the order books for your listings {everyWords(settings.market.every)} (how often is set on Orders) and shows what each would change to; it sends nothing by itself. Turning it off turns Apply automatically off too.
    </Switch>
    <!-- Automatic repricing, named as what it is and by its one name, Apply automatically: the same switch as on Orders. -->
    <Switch name="settings.auto-reprice" bind:on={() => settings.market.auto, (on) => { settings.market.auto = on; if (on) settings.market.autoCheck = true; }} label="Change my prices on warframe.market by itself (Apply automatically)">
      Off unless you turn it on. {#if held}{heldPricesWords(held, settings.market.auto)}.{:else}While MyOrbiter is open, it checks your listings {everyWords(settings.market.every)} (Orders) and sends a new price without asking when a listing's price has drifted:
      more than {BAND_WORDS} from where Reprice would set it: down to the second-cheapest seller online or in game, so one bait listing is never followed, and up no higher than the cheapest;
      at most once {every(DRIFT.cooldownMs)} per listing; and at most {DRIFT.perDay} times a day per listing.
      The one exception is a listing under its own floor, a relic's crack value{onConsole ? "" : ` (${CRACK_FLOOR_UNLESS})`}, a Prime part's or set's ducats, or your minimum: it is lifted to at least that at once.
      {onConsole ? AUTO_LIMITS_CONSOLE : AUTO_LIMITS}. {GREY_AREA}.{/if}
    </Switch>
    <label class="field" data-field="settings.rep-text">
      <span class="register">+rep message</span>
      <input bind:value={settings.market.repText} maxlength="300" placeholder=":)" />
      <span class="hint">What goes with +rep on a trade partner's warframe.market profile (reputation there is a positive review, one per player).</span>
    </label>
    {#if !onConsole}<Switch name="settings.auto-rep" bind:on={settings.market.autoRep} label="Give +rep by itself after a trade">{AUTO_REP_LINE}</Switch>{/if}
    {#if !onConsole}<Switch name="settings.auto-trades" bind:on={settings.market.autoTrades} label="Mark sales sold from the game">{AUTO_TRADES_LINE}</Switch>{/if}
    {#if !onConsole}<Switch name="settings.hide-last-copies" bind:on={settings.market.lastCopy.optIn} label="Hide last copies when a private chat opens">
      Off unless you turn it on. {LAST_COPY_LINE}
    </Switch>
    {#if settings.market.lastCopy.optIn}<label class="field minutes" data-field="settings.last-copy-minutes">
      <span class="register">Hidden for</span>
      <span class="row"><input type="number" min="1" max={MAX_HIDE_MINUTES} step="1" bind:value={settings.market.lastCopy.minutes} oninput={cutHideMinutes} aria-label="Minutes hidden" /> <span class="hint">minutes, at most {MAX_HIDE_MINUTES}</span></span>
    </label>{/if}{/if}
  </section>

  {#if !onConsole}
  <section>
    <div class="hmark"><h3 class="register">Selling</h3><HelpMark part="settings.selling" /></div>
    <p class="hint">Selling rules are on <button type="button" class="link" title="Sell spares, at the foot: save prime parts for sets, sell veiled rivens, the minimum prices" onclick={() => { open = false; ongo("spares#minimums"); }}>Sell spares</button>.</p>
  </section>
  {/if}

  <section>
    <div class="hmark"><h3 class="register">Builds</h3><HelpMark part="settings.builds" /></div>
    <Switch name="settings.builds-from-nox" bind:on={settings.buildsFromNox} label={NOX_SETTING.label}>
      {NOX_SETTING.help} Off: Builds lists none, and its Nox's Frame link still opens the site in your browser.
    </Switch>
  </section>

  <section id="settings-updates" data-card="updates">
    <div class="hmark"><h3 class="register">Updates</h3><HelpMark part="settings.updates" /></div>
    <p class="ver"><img class="wordmark" src={wordmark} alt="This is MyOrbiter" height="28" /> <b class="mono" title="The version, and the channel it came from">{info ? versionLine(info.version, settings.updates) : "…"}</b></p>
    <p class="hint">MyOrbiter is written largely by AI (Claude, by Anthropic), directed by its maintainer, who decides what is built and what is released. <button type="button" class="link" title="Open MyOrbiter's source on GitHub (its README) in your browser" aria-busy={links.isOpening(SOURCE_PAGE)} onclick={() => openUrl(SOURCE_PAGE)}><Opening url={SOURCE_PAGE}>The code is open for anyone to read</Opening></button>.</p>
    <!-- About: the repository's own words (core/about.ts says from where), and its notice files. -->
    <div class="about" data-field="settings.about">
      <h4 class="sub">About</h4>
      <p class="hint"><b>{ABOUT_UNOFFICIAL.lead}</b> {ABOUT_UNOFFICIAL.text}</p>
      <p class="hint"><b>{ABOUT_LICENCE.name}</b> {ABOUT_LICENCE.text} {ABOUT_WARRANTY}</p>
      <div class="row files">{#each ABOUT_FILES as f (f.url)}<button type="button" class="link" title={`Open ${f.label} ${f.what} on GitHub, in your browser`} aria-busy={links.isOpening(f.url)} onclick={() => openUrl(f.url)}><Opening url={f.url}>{f.label}</Opening></button>{/each}</div>
      <p class="hint">Every download carries the same three files.</p>
    </div>
    {#if info && installNote(info.install)}<p class="hint">{installNote(info.install)}</p>{/if}
    <Seg label="Channel" value={settings.updates.channel} options={CHANNELS.map((c) => ({ ...c }))} onchange={(c) => updates.setChannel(c)} />
    <p class="hint">{CHANNELS.find((c) => c.v === settings.updates.channel)?.title}. Switching to a more stable channel never steps back by itself: if its build is older than this one, MyOrbiter offers it here and installs it only when you click.</p>
    {#if updates.unsettled}<p class="hint" data-field="settings.updates-unsettled">{updates.unsettled}</p>{/if}
    {#if !updates.unsettled && updates.followLine}<p class="hint" data-field="settings.updates-follows">{updates.followLine}</p>{/if}
    {#if updates.followable && settings.updates.picked}
      <Switch name="settings.updates-follow" label="Follow the most stable build" bind:on={() => settings.updates.follows, (v) => (v ? updates.follow() : updates.unfollow())}>
        {followSwitchWords("settings", updates.firstReadsStopped, settings.updates.channel)}
      </Switch>
    {/if}
    <div class="row">
      <ProgressButton job={updates.checkJob} busy={updates.checking} label="Check now" disabled={!checks} sizer={["Up to date · 0.1.9999", "Experimental has 0.1.9999", "Couldn't check"]} title={updates.stoppedCheck ?? (checks ? `${updates.unsettled ? "Ask the channels now which one to start on, and look for a newer build there" : `Look for a newer build on ${CHANNEL_LABEL[settings.updates.channel]} now${updates.checkFollows && updates.followable && !updates.firstReadsStopped && settings.updates.picked && settings.updates.follows && settings.updates.channel !== "stable" ?", also reading the more stable channels' file, to follow the most stable build" : ""}`}. MyOrbiter also looks when it starts and every 6 hours; nothing installs without your click.` : (info ? (installNote(info.install) ?? "") : ""))} onclick={() => updates.checkNow()} />
      <!-- Once the build's version is known: before that the page would be another build's, or the list. -->
      {#if info}<button type="button" class="link out" title="Open this build's release page in your browser: what changed, and its downloads" aria-busy={links.isOpening(releasePage(info.version))} onclick={() => openUrl(releasePage(info.version))}><Opening url={releasePage(info.version)}>Release notes<Icon name="external" size={11} /></Opening></button>{/if}
    </div>
    {#if checks}<p class="hint" class:err={updates.outcome?.kind === "failed" && !updates.checking}>{updates.status(now)}<span class="sr" role="status">{updates.headline}</span></p>{/if}
    {#if empty && !updates.checking}
      <div class="offer empty" data-field="settings.updates-empty" transition:reveal>
        <div class="offer-in">
          {#if empty.to}
            <p class="small">{empty.words}. The nearest channel with one is {CHANNEL_LABEL[empty.to.channel]}, at <b class="mono">{empty.to.version}</b>. Switch to it to get updates. {updates.switchWords(settings.updates.channel, empty.to.channel)}.</p>
            <div class="row"><button type="button" class="stamp" data-field="settings.updates-switch" title={`Get updates from ${CHANNEL_LABEL[empty.to.channel]} from now on: MyOrbiter checks it at once, and installs nothing without your click`} onclick={() => empty.to && updates.switchTo(empty.to.channel)}>Switch to {CHANNEL_LABEL[empty.to.channel]}</button></div>
          {:else}
            <p class="small">{empty.words}, and no other channel answered with one just now. MyOrbiter keeps looking every 6 hours.</p>
          {/if}
        </div>
      </div>
    {/if}
    {#if offer && updates.outcome?.kind !== "failed"}
      <div class="offer" transition:reveal>
        <div class="offer-in">
          {#if offer.older}
            <p class="small">{CHANNEL_LABEL[offer.channel]}'s build is <b class="mono">{offer.version}</b>, older than this one ({info?.version}). Switching installs it: a step back, so only when you click.</p>
          {:else}
            <p class="small"><b class="mono">{offer.version}</b> is out on {CHANNEL_LABEL[offer.channel]}.</p>
          {/if}
          {#if noteLines(offer.notes).length}<ul class="notes">{#each noteLines(offer.notes) as line, i (i)}<li>{line}</li>{/each}</ul>{/if}
          <div class="row">
            <ProgressButton job={updates.installJob} tone="gold" label={offer.older ? `Switch to ${CHANNEL_LABEL[offer.channel]}'s ${offer.version}` : "Update and restart"} disabled={!installs} sizer={["Downloading 100%", "Restarting", "Not installed"]} title={installs ? `Download ${offer.version}, check its signature, install it and restart MyOrbiter into it` : (info ? (installNote(info.install) ?? "") : "")} onclick={() => updates.install()} status />
          </div>
        </div>
      </div>
    {/if}
  </section>

  <div id="settings-display"><RenderingSetting /></div>

  <section id="settings-logs">
    <div class="hmark"><h3 class="register">Logs</h3><HelpMark part="settings.logs" /></div>
    <p class="hint">What MyOrbiter did and what went wrong, one line each, for when something misbehaves: TennoScope starting or failing, every change it made to your listings and every request warframe.market turned down, and errors in this window. Never your warframe.market sign-in. TennoScope keeps its own. Send both when you report a problem.</p>
    {#if folders}{@const f = folders}
      <div class="row">
        <ProgressButton job={logJobs.get("myorbiter")} label="Open MyOrbiter's log folder" failLabel="Couldn't open" sizer={["Opened", "Couldn't open"]} disabled={!f.myorbiter} title={f.myorbiter ?? "Only in the desktop app"} onclick={() => openLogs("myorbiter")} status />
        <ProgressButton job={logJobs.get("tennoscope")} label="Open TennoScope's log folder" failLabel="Couldn't open" sizer={["Opened", "Couldn't open"]} disabled={!f.tennoscope} title={f.tennoscope ?? "TennoScope hasn't written a log here yet"} onclick={() => openLogs("tennoscope")} status />
      </div>
      {#if f.myorbiter}<p class="hint path-note">{f.myorbiter}</p>{/if}
    {/if}
    <TimingSetting bind:on={settings.recordTimings} />
  </section>

  <section id="settings-setup">
    <div class="hmark"><h3 class="register">Setup</h3><HelpMark part="settings.setup" /></div>
    <p class="hint">The first start's four steps again: game access, warframe.market, automatic actions and the basics, each showing what is set now. Nothing changes unless you change it there, or press Use defaults on the automatic actions, which switches those off and says which; close it at any step.</p>
    <div class="row"><button class="stamp" data-field="settings.setup-again" title="Open the setup's four steps over MyOrbiter" onclick={() => { open = false; onsetup(); }}>Run setup again</button></div>
  </section>

  <section id="settings-report">
    <div class="hmark"><h3 class="register">Report a bug</h3><HelpMark part="settings.report-bug" /></div>
    <p class="hint">Something not working? Say what happened, and Open on GitHub copies the report and opens MyOrbiter's issue form there (only the version and your system are filled in) for you to paste it in, give it a title and submit; Copy report copies it to send another way. The technical details it can add (version, system, the log's last lines, with sign-ins and players' names hidden) are yours to read first. MyOrbiter never sends anything itself.</p>
    <div class="row"><button class="stamp" title="Open Report a bug (Shift+F1): nothing is posted until you press Submit new issue on GitHub" onclick={() => { open = false; bugReport.show(); }}>Report a bug</button></div>
  </section>

  <section id="settings-developer">
    <div class="hmark"><h3 class="register">Developer options</h3><HelpMark part="settings.developer" /></div>
    <DeveloperOptions bind:settings {open} console={onConsole} {eeFound} />
  </section>


  {/if}

  {#if dirty}
    <div class="unsaved">
      <span class="small">TennoScope's data folder or the EE.log path changed. They apply together, then everything reloads.</span>
      <div class="row">
        <button class="stamp gold" onclick={apply}>Apply and reload</button>
        <button onclick={(e) => { const sheet = e.currentTarget.closest("section, aside, [role=dialog]")?.parentElement ?? null; refocus(e.currentTarget, () => sheet?.querySelector<HTMLElement>("input.path")); revert(); }}>Undo</button>
      </div>
    </div>
  {/if}
</Sheet>

<style>
  .tabs { margin-bottom: -.2rem; }
  section { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1rem; padding-bottom: 1.4rem; border-bottom: 1px solid var(--rule); }
  section:last-child { border-bottom: 0; }
  .sec { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1rem; }
  h3 { margin: 0; color: var(--gold); display: flex; align-items: center; }
  .hmark > :global(.helpmark) { margin-left: auto; }
  .sub { margin: .4rem 0 0; font-size: .88rem; font-weight: 600; color: var(--platinum); }
  .minutes input { width: 5rem; }
  .shows { display: flex; flex-wrap: wrap; gap: .4rem; margin: -.3rem 0 .2rem; }
  .field { display: grid; grid-template-columns: minmax(0, 1fr); gap: .4rem; }
  .path { font-family: var(--face-register); font-size: .74rem; }
  /* What's used when the field is empty: dimmer and slanted, so it doesn't read as typed in. */
  .path::placeholder { text-transform: none; letter-spacing: 0; font-size: .74rem; font-style: italic; color: var(--platinum-deep); opacity: .7; }
  .hint { font-size: .76rem; color: var(--platinum-deep); }
  .path-note { word-break: break-all; margin: .3rem 0 0; }
  /* The program's path (under an AppImage, a long /tmp/.mount_… one): sized by the row, never by
     its own length, so it ends in an ellipsis (the full path is its title) instead of widening the panel. */
  .program { flex: 1 1 0; width: 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--platinum-dim); }
  .hint.err { color: var(--oxblood); }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .row { display: flex; align-items: center; gap: .6rem; }
  .pagelist { list-style: none; margin: 0; padding: 0; display: grid; gap: .3rem; }
  .pagelist li { display: grid; grid-template-columns: 1fr auto auto; align-items: center; gap: .5rem; }
  .secrow { display: grid; grid-template-columns: 1fr auto auto; align-items: center; gap: .5rem; margin-top: .3rem; }
  .secrow .register { color: var(--gold-dim); }
  .pagelist :global(.chip) { justify-self: stretch; justify-content: flex-start; }
  .mv { width: 32px; height: 32px; padding: 0; line-height: 0; display: inline-flex; align-items: center; justify-content: center; }
  .mv :global(svg) { transform: rotate(-90deg); }
  .mv.down :global(svg) { transform: rotate(90deg); }
  /* Unsaved paths: pinned to the bottom of the panel, so it can't be missed whichever field changed. */
  .ver { margin: 0; display: flex; align-items: center; gap: .8rem; flex-wrap: wrap; }
  /* The wordmark at its smallest with the craft as the O (about 20 px cap height; smaller, the plain-O variant). */
  .wordmark { display: block; height: 28px; width: auto; }
  .ver b { color: var(--platinum); font-weight: 600; }
  .mono { font-family: var(--face-figures); font-variant-numeric: tabular-nums; }
  .link.out { display: inline-flex; align-items: center; gap: .35rem; }
  /* About: under the line on how MyOrbiter is written, its own heading, the notice files in a row. */
  .about { display: grid; gap: .5rem; }
  .about p, .about .sub { margin: 0; }
  .about .files { flex-wrap: wrap; gap: .4rem 1.2rem; }
  /* The files by their own names, in their own case (NOTICE.md, not NOTICE.MD). */
  .about .files .link { text-transform: none; letter-spacing: .04em; font-family: var(--face-figures); }
  .offer-in { display: grid; gap: .7rem; padding: .9rem 1rem; background: var(--raised); border: 1px solid var(--gold-dim); box-shadow: inset 3px 0 0 var(--gold); }
  .offer-in p { margin: 0; }
  .notes { margin: 0; padding-left: 1.1rem; display: grid; gap: .2rem; font-size: .8rem; color: var(--platinum-dim); }
  .unsaved { position: sticky; bottom: -2rem; display: grid; gap: .7rem; padding: 1rem 1.1rem; background: var(--raised); border: 1px solid var(--gold-dim); box-shadow: inset 3px 0 0 var(--gold); }
</style>
