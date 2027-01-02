<script lang="ts">
  // Builds: mod and arcane loadouts for anything that takes them. Pick an item (yours first): one
  // line says what it is, and its builds are tabs, one shown at a time: yours first (favourites, then
  // the newest), then MyOrbiter's own suggestion for each of three tiers by what they take (no
  // Catalyst; a Catalyst; a Catalyst, Forma and adapters), then the ones opened from a site, and last
  // the builds other sites list, with how old they may be. Each tab says what its build still needs.
  // A build shows the Arsenal's slot grid, why it's in its tier, and what you're missing of it: where a mod or
  // arcane you lack is got, with the cheapest seller's whisper, and the Endo and credits ranking its
  // mods takes against what the last inventory read holds (settings.game). Modular gear also gets its
  // part recipes; a kitgun chamber is built as a Secondary or a Primary, picked on its page. The
  // landing lists every saved build by item (Your builds, with New build), and those for an item
  // MyOrbiter no longer knows, to read and delete.
  //
  // Sources: what you paste or make, MyOrbiter's suggestions, and any network source registered with
  // the builds core (source.ts: a site's, only with its permission on record): Nox's Frame, read on
  // demand when the setting is on (nox.ts), its top builds listed to open. MyOrbiter
  // never reads Overframe: its popular builds come from a list bundled with the app (collected with
  // its permission, lists only), each a link to the build on overframe.gg, and its buttons open the
  // site in your browser.
  import { links, openUrl } from "../links.svelte";
  import Opening from "../ui/Opening.svelte";
  import type { Model } from "../core/model";
  import type { Settings } from "../backend";
  import type { CatalogItem, InventoryRow } from "../core/types";
  import {
    bestCopy,
    buildSources,
    buildsFor,
    filterByAge,
    missing,
    removeBuild,
    saveBuild,
    sourceBuilds,
    tierOf,
    toggleFavourite,
    newBuildId,
    withinAge,
    NOX_HOST,
    type Build,
    type GearKind,
    type MissingReport,
    type Tier,
    type TierResult,
  } from "../core/builds";
  import { canSuggest, heldFrom, modIndex, ownedFrom, suggest, toBuild, variantsFor, type RivenContext, type Suggestion } from "../core/builds/suggest";
  import { parseRiven, rivenTables, unpackListed, weaponSlug, type Riven } from "../core/rivens";
  import { rivens } from "../rivenStore.svelte";
  import { ageLine, ageFromInput, arrange, buildCount, buildStatus, buildTabs, fewTabs, openTab, SITES_TAB, sitesWord, tabStatus, buildableItems, buildKindFor, isOverframe, buildKindOf, kindChoices, kindLabelOf, KIND_LABEL, noxUrl, onLanding, overframeUrl, PerBuild, recentItems, savedFrom, startingItems, tagsIn, TIER_NAME, TIER_TIP, TIERS, unknownItemBuilds, withTags, yourBuilds, type Shown, type Wallet } from "../core/buildsPage";
  import { byFamily } from "../ui/builds/tags";
  import { formaOn } from "../core/builds/forma";
  import { copyTier as copyTierOf, hiddenByAge, opensOn, replaceBuild } from "../core/buildsPage";
  import { suggestionCopy } from "../core/builds/suggest";
  import { recipeItem } from "../core/recipes";
  import { inHand, reviveNext } from "../core/collection";
  import { foundryTag } from "../core/foundry";
  import { familyOf } from "../core/modular";
  import { loosePart } from "../core/builds/missing";
  import { takeIntent } from "../intent.svelte";
  import { shownPage, whenIdle, whileShown } from "../pane.svelte";
  import { UndoSlots } from "../undo.svelte";
  import { arrive, calm, flip, leave, reveal } from "../motion";
  import { useNox } from "../nox";
  import PageHead from "../ui/PageHead.svelte";
  import HelpMark from "../ui/HelpMark.svelte";
  import Art from "../ui/Art.svelte";
  import Thumb from "../ui/Thumb.svelte";
  import Icon from "../ui/Icon.svelte";
  import UndoSlot from "../ui/UndoSlot.svelte";
  import { kindIcon } from "../ui/GameIcon.svelte";
  import { kindSlot, SLOTS, SLOT_LABEL, type Slot } from "../core/kinds";
  import { buildDate } from "../core/builds/store";
  import ItemPicker from "../ui/builds/ItemPicker.svelte";
  import BuildCard, { type Extras } from "../ui/builds/BuildCard.svelte";
  import YourBuilds, { type YourBuildGroup, type YourBuildRow } from "../ui/builds/YourBuilds.svelte";
  import PasteDialog from "../ui/builds/PasteDialog.svelte";
  import BuildEditor from "../ui/builds/BuildEditor.svelte";
  import Recipes from "../ui/builds/Recipes.svelte";
  import NoxList from "../ui/builds/NoxList.svelte";
  import OverframeList from "../ui/builds/OverframeList.svelte";
  import Kind from "../ui/Kind.svelte";
  import { errorText } from "../core/errorText";

  let { model, settings = $bindable() }: { model: Model; settings: Settings } = $props();
  // Nox's Frame: registered with the builds core on the first mount (then sourceBuilds includes it).
  const nox = useNox(() => settings.buildsFromNox);

  // ---------------------------------------------------------------- the item

  const items = $derived(buildableItems(model.catalogByUnique.values(), (u) => inHand(model, u)));
  const byUnique = $derived(new Map(items.map((x) => [x.unique, x])));
  let pick = $state<string | null>(null);
  /** Items opened this session, newest first. */
  let opened = $state<string[]>([]);
  const recent = $derived(recentItems(opened, settings.builds).map((u) => byUnique.get(u)).filter((x) => !!x));
  // ---------------------------------------------------------------- nothing picked yet

  /** New build pressed with nothing picked: the picker asks what for, and the editor opens on the pick. */
  let wantNew = $state(false);
  let picker = $state<{ focus: () => void } | null>(null);
  /** Browse by kind: the picker lists one kind only. */
  let browse = $state<Slot | null>(null);
  /** The width the landing has, for how many cards fit in a row (more in a wider pane, never wider cards). */
  let landW = $state(0);
  const landWide = $derived(landW >= 990);
  const cardsN = $derived(Math.max(2, Math.min(5, Math.floor(((landWide ? landW - 316 : landW) + 16) / 256))));
  /** Your most built: the items with the most saved builds, then the most recent; without any, your gear with the most Forma (no figure where the gear isn't read). */
  const mostBuilt = $derived.by(whileShown("builds", () => {
    const per = new Map<string, { n: number; last: number }>();
    for (const b of settings.builds) {
      if (isOverframe(b)) continue;
      const e = per.get(b.item) ?? { n: 0, last: 0 };
      e.n++;
      e.last = Math.max(e.last, buildDate(b));
      per.set(b.item, e);
    }
    const rows = [...per].flatMap(([u, e]) => {
      const c = model.catalogByUnique.get(u);
      const k = c ? buildKindOf(c) : null;
      return c && k ? [{ unique: u, name: c.name, label: kindLabelOf(c, k), fig: e.n, unit: e.n === 1 ? "build" : "builds", last: e.last }] : [];
    }).sort((a, b) => b.fig - a.fig || b.last - a.last);
    if (rows.length) return rows.slice(0, 9);
    return startingItems(items, (u) => { const c = bestCopy(model.gear, u); return c ? (c.p ?? 0) + (c.f & 1) : 0; }, 9)
      .map((x) => ({ unique: x.unique, name: x.name, label: x.label, fig: formaOn(bestCopy(model.gear, x.unique)), unit: "Forma", last: 0 }));
  }));
  /** No saved build and no gear read for any of them: they are things you own by name, not a "most". */
  const unranked = $derived(mostBuilt.every((r) => r.fig == null));
  const startTitle = $derived(unranked ? "Start with something you own" : "Your most built");
  const alsoTitle = $derived(unranked ? "More of yours" : "Also often built");
  /** The Endo and credits the last inventory read gave, for the cost of ranking a build's mods. */
  const wallet = $derived<Wallet>({ endo: settings.game.endo, credits: settings.game.credits });
  /** Every saved build, by item, each with its tier and what you're missing of it (worked out once per build and collection). */
  const yourRows = new PerBuild<YourBuildRow>();
  /** The landing shows: nothing picked, or a pick that takes no build. */
  const landing = $derived(onLanding(pick ? model.catalogByUnique.get(pick) : null));
  const yours = $derived.by(whileShown("builds", (): YourBuildGroup[] => {
    if (!landing) return [];
    return yourBuilds(settings.builds, model.catalogByUnique).map((g) => ({
      item: g.item,
      label: kindLabelOf(g.item, g.builds[0].kind),
      rows: g.builds.map(({ build: b, kind: k }) => yourRows.get(b, model, () => {
        const t = tierOf(b, g.item, model.catalogByUnique, k);
        const r = missing(b, model, { tier: t, kind: k });
        return { b, tier: t, ...buildCount(r) };
      }, k)),
    }));
  }));
  /** Saved builds for an item MyOrbiter no longer knows (or that takes no build): kept, listed to read and delete. */
  const orphans = $derived.by(whileShown("builds", () => (!landing ? [] : unknownItemBuilds(settings.builds, model.catalogByUnique))));
  /** Browse by kind: how many things of each kind take a build, and how many of them are yours. */
  const byKind = $derived(SLOTS.map((slot) => {
    const of = items.filter((x) => kindSlot(x.kind) === slot);
    return { slot, n: of.length, mine: of.filter((x) => x.owned).length };
  }).filter((r) => r.n));
  const kindMax = $derived(Math.max(1, ...byKind.map((r) => r.n)));
  const only = $derived(browse ? { label: SLOT_LABEL[browse], test: (x: { kind: string }) => kindSlot(x.kind) === browse } : null);
  function browseKind(slot: Slot) {
    browse = slot;
    picker?.focus();
  }
  function newBuild() {
    if (item && kind) {
      editing = { build: blank(), copy: false };
      return;
    }
    wantNew = true;
    // Asked for anything: a kind picked earlier under Browse by kind doesn't narrow it.
    browse = null;
    picker?.focus();
  }
  function openBuild(b: Build) {
    // Opening a saved build is not the pick New build asked for.
    wantNew = false;
    choose(b.item);
    // A kitgun chamber's build opens on the kind it was kept as (or its grip's).
    const it = model.catalogByUnique.get(b.item);
    const k = it ? buildKindFor(b, it) : null;
    if (k === "primary" || k === "secondary") chamberKind = k;
    later(() => bring(b));
  }

  const item = $derived<CatalogItem | null>(pick ? (model.catalogByUnique.get(pick) ?? null) : null);
  /** The kinds the item's page offers: a kitgun chamber's Secondary and Primary; anything else its one kind. */
  const kinds = $derived(item ? kindChoices(item) : []);
  /** A kitgun chamber's builds shown: as a Secondary (as before there was a choice) or as a Primary. */
  let chamberKind = $state<GearKind>("secondary");
  const kind = $derived<GearKind | null>(kinds.length > 1 ? (kinds.includes(chamberKind) ? chamberKind : kinds[0]) : (kinds[0] ?? null));
  const label = $derived(item && kind ? kindLabelOf(item, kind) : "");

  /** Your copy that's furthest along, and the tier it stands at now. */
  const copy = $derived(pick ? bestCopy(model.gear, pick, kind) : null);
  const copyTier = $derived<Tier | null>(copyTierOf(copy));
  const owned = $derived(pick ? inHand(model, pick) > 0 : false);
  /** Not in hand, but on its way: in the Foundry, or only the part a modular one goes by. */
  const coming = $derived.by(() => {
    if (!pick || owned) return null;
    const f = foundryTag(model, { unique: pick });
    if (f) return f;
    const caught = item && reviveNext(model, item);
    if (caught) return { label: caught.tag, tone: "ok", title: caught.how };
    const loose = loosePart(model, pick);
    return loose ? { label: `${familyOf(pick)!.part.replace(/^./, (x) => x.toUpperCase())} in hand`, tone: "", title: loose } : null;
  });

  /** The tab picked (buildTabs' keys, or SITES_TAB); the one open is `open`, below. */
  let sel = $state<string | null>(null);
  /** Every tab of a long list of builds, not the first few. */
  let allTabs = $state(false);
  /** The tag filter is open. */
  let tagsOpen = $state(false);
  function choose(u: string) {
    if (!model.catalogByUnique.has(u)) return;
    pick = u;
    opened = [u, ...opened.filter((x) => x !== u)].slice(0, 12);
    showOld = false;
    picked = [];
    allTabs = false;
    tagsOpen = false;
    variantOf = { low: null, medium: null, high: null };
    // On the builds saved for it, when there are some (a chamber on the kind they are built as);
    // else on the suggestion for the tier your copy stands at.
    const it = model.catalogByUnique.get(u)!;
    const own = opensOn(settings.builds.filter((b) => !undo.has(b.id)), it);
    chamberKind = own?.kind === "primary" ? "primary" : "secondary";
    sel = own ? own.build.id : `live:${copyTierOf(bestCopy(model.gear, u, chamberKind)) ?? "low"}`;
    browse = null;
    // New build was pressed before anything was picked: its editor opens for what was just picked.
    if (wantNew) {
      wantNew = false;
      later(() => kind && (editing = { build: blank(), copy: false }));
    }
  }
  // A link may ask for an item: "builds?item=/Lotus/…" (Builds on an item's details), or its name;
  // and with "show=sites" for the builds other sites list, "show=suggested" for MyOrbiter's.
  $effect(() => {
    const want = takeIntent("builds");
    if (!want?.item) return;
    const u = model.catalogByUnique.has(want.item) ? want.item : items.find((x) => x.name.toLowerCase() === want.item.toLowerCase())?.unique;
    // The page shows first; the item's builds a frame later.
    if (u) requestAnimationFrame(() => setTimeout(() => {
      choose(u);
      if (want.show === "sites") sel = SITES_TAB;
      else if (want.show === "suggested") sel = `live:${copyTier ?? "low"}`;
    }, 0));
  });

  // ---------------------------------------------------------------- the builds

  let showOld = $state(false);
  const now = $derived(model.observedAt ? Math.max(Date.now(), model.observedAt.getTime()) : Date.now());
  // Overframe's builds are links only (Overframe allows linking, not showing them): kept apart,
  // never a tab, never drawn or checked against your inventory.
  // A kitgun chamber shows the builds of the kind picked (each kept with its own, or its grip's).
  const savedAll = $derived(pick ? buildsFor(settings.builds, pick).filter((b) => !isOverframe(b) && (kinds.length < 2 || !item || buildKindFor(b, item) === kind)) : []);

  // MyOrbiter's suggestions: from the mods you hold (an aura or stance to get shown, uncounted), for each tier, in the variant picked on its card.
  // These, the suggestions and the tabs' builds wait while the page is hidden, like mostBuilt: a
  // sync then doesn't work them out again for nobody (whileShown).
  const rows = $derived.by(whileShown("builds", () => [...model.inventoryByBase.values()].flat() as InventoryRow[]));
  const owns = $derived.by(whileShown("builds", () => ownedFrom(rows)));
  /** Everything held (shards, companions, the Grimoire…), so the loadout can mark what you have. */
  const held = $derived.by(whileShown("builds", () => heldFrom(rows)));
  let variantOf = $state<Record<Tier, string | null>>({ low: null, medium: null, high: null });
  const variants = $derived(item && canSuggest(item) ? variantsFor(item).map((v) => ({ id: v.id, label: v.label, tags: v.tags })) : []);
  // A weapon's ideal riven: your rivens for it, and the listings the Rivens page last read for it.
  const takesRiven = $derived(kind === "primary" || kind === "secondary" || kind === "melee" || kind === "archgun" || kind === "companionWeapon");
  $effect(() => {
    if (!takesRiven) return;
    void rivens.loadSaved(settings.market.platform);
    void rivens.loadMeta();
  });
  let tablesMemo: { cat: unknown; t: ReturnType<typeof rivenTables> } | null = null;
  const rivenCtx = $derived.by((): RivenContext | null => {
    if (!takesRiven || !item) return null;
    const tables = tablesMemo?.cat === model.catalogByUnique ? tablesMemo.t : (tablesMemo = { cat: model.catalogByUnique, t: rivenTables(model.catalogByUnique.values()) }).t;
    const mine = (settings.game.rivens ?? []).map((r) => parseRiven(model, tables, r)).filter((r): r is Riven => !!r);
    const slug = rivens.meta ? weaponSlug(rivens.meta, item.uniqueName, item.name) : null;
    const w = slug ? rivens.saved?.weapons[slug] : undefined;
    return { mine, market: w ? { listed: unpackListed(w.listed), at: w.at } : null };
  });
  let indexMemo: { cat: unknown; idx: ReturnType<typeof modIndex> } | null = null;
  const index = () => (indexMemo?.cat === model.catalogByUnique ? indexMemo.idx : (indexMemo = { cat: model.catalogByUnique, idx: modIndex([...model.catalogByUnique.values()]) }).idx);
  // Worked out when the app is idle after the page opens, so the first item picked answers at once,
  // in a quiet moment (lib/pane.svelte.ts). Again for a new collection only while the page is on
  // screen: out of sight, every sync would have it worked out again for nobody, on top of the sync.
  $effect(() => {
    void model;
    if (indexMemo && !shownPage("builds")) return;
    return whenIdle(() => {
      index();
      void owns;
    });
  });
  const suggestions = $derived.by(whileShown("builds", (): Partial<Record<Tier, Suggestion>> => {
    if (!item || !canSuggest(item)) return {};
    try {
      const idx = index();
      return Object.fromEntries(TIERS.map((t) => [t, suggest(item, t, owns, idx, now, held, rivenCtx, variantOf[t])])) as Record<Tier, Suggestion>;
    } catch (e) {
      console.error("MyOrbiter's suggestion failed:", e);
      return {};
    }
  }));
  const suggested = $derived.by(whileShown("builds", () => Object.fromEntries(Object.entries(suggestions).map(([t, s]) => [t, toBuild(s, now) as unknown as Build])) as Partial<Record<Tier, Build>>));
  /** A suggestion's aura or stance the player doesn't own: shown, not counted (by the build shown). */
  const uncountedOf = $derived(new Map(TIERS.flatMap((t) => (suggested[t] && suggestions[t]?.uncounted.length ? [[suggested[t]!, suggestions[t]!.uncounted] as const] : []))));

  // A network source's builds (Nox's Frame, when it's on): read once per item, on choosing it, with
  // no age limit (the page hides old ones itself, so "show" needs no second read).
  // The catalog the reads use: the same map across syncs (core/model.ts keeps it per catalog list),
  // so a sync, which makes a new model, doesn't read the item's sources again.
  const catalog = $derived(model.catalogByUnique);
  let net = $state<{ item: string | null; state: "none" | "reading" | "done"; builds: Build[]; errors: { source: string; label: string; error: string }[]; labels: string[] }>({ item: null, state: "none", builds: [], errors: [], labels: [] });
  let netTry = $state(0);
  $effect(() => {
    void netTry;
    const it = item;
    if (!it) return;
    const noxOn = settings.buildsFromNox;
    const sources = buildSources().filter((s) => s.network && (noxOn || s.id !== NOX_HOST));
    const labels = sources.map((s) => s.label);
    if (!sources.length) {
      net = { item: it.uniqueName, state: "none", builds: [], errors: [], labels };
      return;
    }
    net = { item: it.uniqueName, state: "reading", builds: [], errors: [], labels };
    let gone = false;
    void sourceBuilds(it, { catalog, maxAgeDays: 0, now: Date.now() }).then(
      (r) => {
        if (gone) return;
        const name = (id: string) => buildSources().find((s) => s.id === id)?.label ?? id;
        net = { item: it.uniqueName, state: "done", builds: r.builds.filter((b) => b.item === it.uniqueName && b.source !== "orbiter"), errors: r.errors.map((e) => ({ ...e, label: name(e.source), error: errorText(e.error) })), labels };
      },
      (e) => {
        if (!gone) net = { item: it.uniqueName, state: "done", builds: [], errors: [{ source: "?", label: labels.join(", "), error: String(e) }], labels };
      },
    );
    return () => (gone = true);
  });
  /** Nox's Frame builds opened from its list this session (any item), newest first. */
  let noxOpened = $state.raw<Build[]>([]);
  const siteAll = $derived.by(() => {
    if (!pick) return [];
    const mine = noxOpened.filter((b) => b.item === pick);
    const ids = new Set(mine.map((b) => b.id));
    return [...mine, ...(net.item === pick ? net.builds : []).filter((b) => !ids.has(b.id))].filter((b) => !isOverframe(b));
  });
  /** Overframe links for the item: saved ones (from before, or pasted with an Overframe link) and any a permitted source lists. */
  const overframeLinks = $derived.by(() => {
    if (!pick) return [];
    const mine = buildsFor(settings.builds, pick).filter(isOverframe);
    const ids = new Set(mine.map((b) => b.id));
    const listed = (net.item === pick ? net.builds : []).filter((b) => isOverframe(b) && !ids.has(b.id));
    return [...mine, ...listed].map((b) => ({ build: b, saved: ids.has(b.id) }));
  });
  const siteFresh = $derived(filterByAge(siteAll, settings.buildsMaxAgeDays, now));
  const site = $derived(showOld ? siteAll : siteFresh);
  /** Nox's Frame's list shows (the setting on, an item that takes a build). */
  const noxShows = $derived(settings.buildsFromNox && !!item && !!kind);
  /** Nox's Frame's listed builds hidden for their age (NoxList's count). */
  let noxHidden = $state(0);
  /** Nox's Frame's listed builds shown. */
  let noxListed = $state(0);
  // Counted whether or not they're shown, so "Hide old ones" stays while they are.
  const hiddenOld = $derived(hiddenByAge(savedAll, siteAll, settings.buildsMaxAgeDays, now) + (noxShows ? noxHidden : 0));

  // Tiers and reports, worked out once per build (a build is replaced, never changed, when edited)
  // and again for a new catalog (a tier) or a new collection (a report, and the tier it reads), and
  // for the kind shown (a site build is listed under both of a kitgun chamber's kinds).
  const tiers = new PerBuild<TierResult>();
  const tierFor = (b: Build): TierResult => tiers.get(b, model.catalogByUnique, () => tierOf(b, item!, model.catalogByUnique, kind!, { uncounted: uncountedOf.get(b) }), kind!);
  const reports = new PerBuild<MissingReport>();
  const reportFor = (b: Build): MissingReport => reports.get(b, model, () => missing(b, model, { tier: tierFor(b), kind: kind! }), kind!);
  const arranged = $derived.by(whileShown("builds", () => (item && kind ? arrange(savedAll, site, suggested, tierFor) : { low: [], medium: [], high: [] })));
  // Tags: the ones on all of this item's builds; picking some keeps the builds carrying them all.
  let picked = $state<string[]>([]);
  const tags = $derived(tagsIn(TIERS.flatMap((t) => arranged[t].map((s) => s.build))));
  const tagGroups = $derived(byFamily(tags));
  const filtered = $derived(Object.fromEntries(TIERS.map((t) => [t, withTags(arranged[t], picked)])) as Record<Tier, Shown[]>);
  // The tabs, what each says of its build, and the one open. One picked that is gone (deleted, hidden
  // for its age or its tags, of a chamber's other kind) leaves the first open.
  const tabs = $derived(buildTabs(filtered, savedAll));
  const open = $derived(openTab(tabs, sel));
  const row = $derived(fewTabs(tabs, open, allTabs));
  const shown = $derived(tabs.find((t) => t.key === open)?.shown ?? null);
  const countOf = (s: Shown) => buildCount(reportFor(s.build));
  const deleted = (s: Shown) => s.saved && undo.has(s.build.id);
  const tabTip = (t: (typeof tabs)[number]) => [
    `${t.name}${t.by === "suggested" ? ": MyOrbiter's suggestion" : t.by === "yours" ? ", one of your builds" : `, from ${t.by}`}. ${buildStatus(countOf(t.shown))}`,
    TIER_TIP[t.by === "suggested" ? (t.key.slice(5) as Tier) : t.shown.tier.tier],
    t.by === "suggested" && t.key === `live:${copyTier}` ? "Your copy has what this tier takes." : "",
  ].filter(Boolean).join("\n");
  const sitesSay = $derived(sitesWord({
    reading: net.item === pick && net.state === "reading",
    failed: net.item === pick ? (net.errors[0]?.label ?? null) : null,
    hidden: showOld ? 0 : hiddenOld,
    nox: noxShows,
  }));
  /** One tab stop for the row; ←/→ open the tab before or after (round), Home and End the first and last. */
  function tabKey(e: KeyboardEvent) {
    const all = [...row.tabs.map((t) => t.key), SITES_TAB];
    const i = all.indexOf(open);
    const to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : null;
    if (to == null) return;
    e.preventDefault();
    sel = all[(to + all.length) % all.length];
    const list = (e.currentTarget as HTMLElement).closest('[role="tablist"]');
    queueMicrotask(() => list?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus());
  }
  const toggleTag = (t: string) => (picked = picked.includes(t) ? picked.filter((x) => x !== t) : [...picked, t]);
  const extrasOf = (s: Shown): Extras | null => {
    if (s.build.source !== "orbiter" || s.saved) return null;
    const sug = Object.values(suggestions).find((x) => x?.id === s.build.id);
    if (!sug) return null;
    const t = sug.tier;
    return { why: sug.reasons, upgrades: sug.upgrades, loadout: sug.loadout ?? null, riven: sug.riven ?? null, variants, variant: sug.variant.id, onvariant: (id: string) => (variantOf = { ...variantOf, [t]: id }) };
  };

  // ---------------------------------------------------------------- changes

  const undo = new UndoSlots();
  $effect(() => () => undo.flush());
  /** The build just saved: it arrives with a gold edge. */
  let fresh = $state<string | null>(null);
  function keep(b: Build, was?: string) {
    settings.builds = was ? replaceBuild(settings.builds, was, b) : saveBuild(settings.builds, b);
    fresh = b.id;
    // It opens, whatever would hide it; an Overframe link is no build to show, only a line among the other sites'.
    unhide(b);
    sel = isOverframe(b) ? SITES_TAB : b.id;
    setTimeout(() => fresh === b.id && (fresh = null), 1200);
  }
  /** After the next paint: the dialog closes on the press, the list changes a frame later. */
  const later = (f: () => void) => requestAnimationFrame(() => setTimeout(f, 0));
  /** MyOrbiter's live suggestion as the player keeps it: with its loadout's shards and Helminth, under an id of its own. */
  const kept = (s: Shown): Build => {
    const sug = s.build.source === "orbiter" && !s.saved ? Object.values(suggestions).find((x) => x?.id === s.build.id) : undefined;
    return sug ? suggestionCopy(sug) : { ...s.build, importedAt: Date.now() };
  };
  function fav(s: Shown) {
    if (s.saved) settings.builds = toggleFavourite(settings.builds, s.build.id);
    // The live suggestion with a copy saved already: the star is the copy's.
    else if (s.copy) settings.builds = toggleFavourite(settings.builds, s.copy.id);
    else settings.builds = saveBuild(settings.builds, s.build.source === "orbiter" ? { ...kept(s), favourite: true } : { ...s.build, favourite: true });
  }
  function del(s: Shown) {
    undo.hold(s.build.id, () => (settings.builds = removeBuild(settings.builds, s.build.id)));
  }
  let pasting = $state(false);
  let editing = $state<{ build: Build; copy: boolean } | null>(null);
  function blank(): Build {
    return { id: newBuildId(), item: pick!, kind: kind!, mods: [], arcanes: [], shards: [], source: "mine", importedAt: Date.now() };
  }

  // ---------------------------------------------------------------- the age setting

  // A number input bound with bind:value gives a number (null when empty), not text.
  let ageText = $state<number | string | null>(settings.buildsMaxAgeDays);
  $effect(() => {
    ageText = settings.buildsMaxAgeDays;
  });
  function setAge() {
    settings.buildsMaxAgeDays = ageFromInput(ageText);
    ageText = settings.buildsMaxAgeDays;
  }

  // ---------------------------------------------------------------- Nox's Frame's list

  const noxError = $derived(net.item === pick ? (net.errors.find((e) => e.source === NOX_HOST)?.error ?? null) : null);
  /**
   * Nox's Frame as the list reads it. The list's own Try again asks the site without the page's
   * read: once the site answers it, the error the page kept from its own read is no longer true, so
   * it is dropped and the tab stops saying the site didn't answer. (With the error gone the list
   * asks once more, as after any read of the page; the source gives it the answer just read.)
   */
  const noxOfList: typeof nox = {
    ...nox,
    async listing(it, ctx, opts) {
      const got = await nox.listing(it, ctx, opts);
      if (net.item === it.uniqueName && net.errors.some((e) => e.source === NOX_HOST)) net = { ...net, errors: net.errors.filter((e) => e.source !== NOX_HOST) };
      return got;
    },
  };
  /** Clears the tags and the age that would hide a build (a saved one is never hidden for its age). */
  function unhide(b: Build) {
    if (picked.length && !withTags([{ build: b }], picked).length) picked = [];
    if (!showOld && !savedAll.some((x) => x.id === b.id) && !withinAge(b, settings.buildsMaxAgeDays, now)) showOld = true;
  }
  /** Shows a build on the page: its tab open, the tags and age that would hide it cleared, scrolled to, edged in gold. */
  function bring(b: Build) {
    if (!item || !kind) return;
    unhide(b);
    sel = b.id;
    fresh = b.id;
    setTimeout(() => fresh === b.id && (fresh = null), 1200);
    later(() => document.querySelector(".pane.shown .btabs")?.scrollIntoView({ block: "nearest", behavior: calm.current ? "auto" : "smooth" }));
  }
  function noxOpen(b: Build) {
    noxOpened = [b, ...noxOpened.filter((x) => x.id !== b.id)];
    bring(savedAll.find((x) => x.id === b.id) ?? b);
  }
  function noxShow(url: string): boolean {
    const b = savedFrom(savedAll, url) ?? savedFrom(siteAll, url);
    if (!b) return false;
    bring(b);
    return true;
  }
</script>

{#snippet hero()}
  <div class="arsenal" class:one={item && kind}>
    {#if item && kind}
      {@const doubler = kind === "warframe" || kind === "companion" || kind === "archwing" || kind === "necramech" ? "Reactor" : "Catalyst"}
      <!-- The item in one line, so its build starts on the first screen; another one is found at its end. -->
      <div class="item">
        <Thumb file={model.imageOf(item.name)} size={44} />
        <h2 class="mark nm">{item.name}</h2>
        <span class="register"><Kind kind={label} /></span>
        <p class="yours">
          {#if owned}
            <span class="tag good" title="You have it">Yours</span>
            {#if copy}
              <span title="Your copy's Orokin {doubler}" class:on={!!(copy.f & 1)}>{copy.f & 1 ? "✓" : "✕"} {doubler}</span>
              <span title="Forma on your copy">{copy.p ?? 0} Forma</span>
              {#if kind === "warframe" || kind === "primary" || kind === "secondary" || kind === "melee"}<span title="Your copy's Exilus slot" class:on={!!(copy.f & 2)}>{copy.f & 2 ? "✓" : "✕"} Exilus</span>{/if}
              {#if copyTier}<span title="Your copy has what this tier takes. {TIER_TIP[copyTier]}">Set up for {TIER_NAME[copyTier]}</span>{/if}
            {:else if !model.gear}<span title="Your copy's Catalyst and Forma show once TennoScope reads your gear.">{doubler} and Forma not read yet</span>{/if}
          {:else if coming}<span class="tag {coming.tone}" title={coming.title}>{coming.label}</span>
          {:else}<span>You don't have it yet.</span>{/if}
        </p>
        {#if kinds.length > 1}
          <div class="as" role="radiogroup" aria-label="Built as">
            <span class="register">Built as</span>
            {#each kinds as k (k)}
              <button type="button" role="radio" class="ask" class:on={kind === k} aria-checked={kind === k} title={kind === k ? `Showing ${item.name}'s builds as a ${KIND_LABEL[k]}: a kitgun's grip makes its chamber one or the other` : `Show ${item.name}'s builds as a ${KIND_LABEL[k]} instead (a ${k === "primary" ? "primary" : "secondary"} grip)`} onclick={() => (chamberKind = k)}>{KIND_LABEL[k]}</button>
            {/each}
          </div>
        {/if}
        <div class="another"><ItemPicker bind:this={picker} {model} {items} recent={recent.filter((r) => r.unique !== pick)} onpick={choose} {only} onclear={() => (browse = null)} placeholder="Find another…" beside /></div>
      </div>
    {:else}
      <div class="find">
        <ItemPicker bind:this={picker} {model} {items} {recent} onpick={choose} autofocus={!pick} {only} onclear={() => (browse = null)} placeholder={wantNew ? "What is the new build for? Find a warframe, weapon, companion…" : undefined} />
        {#if recent.length}
          <div class="recent" aria-label="Recent">
            {#each recent.slice(0, 5) as r (r.unique)}
              <button type="button" class="rc" title="Builds for {r.name}" onclick={() => choose(r.unique)}><Thumb file={model.imageOf(r.name)} size={20} />{r.name}</button>
            {/each}
          </div>
        {/if}
      </div>
    {/if}
    {#if !(item && kind) && !mostBuilt.length && !yours.length}
      <p class="lead dim">Pick anything that takes mods: a warframe or its exalted weapon, any weapon, a companion or its weapon, an archwing, arch-gun or arch-melee, a Necramech, a kitgun chamber, zaw strike or amp prism. Its builds, MyOrbiter's suggestion and what you're missing for each show here.</p>
    {/if}
  </div>
{/snippet}

<div class="page"><div class="page-inner">
  <PageHead title="Builds" help={{ hero: "builds.arsenal" }} brief="Mod builds for anything, and what you're missing." blurb="Mod and arcane builds for anything that takes them: yours, then MyOrbiter's suggestion for each of three tiers by what they take, with what you're missing of each against your inventory. Paste a build from anywhere, make your own, or start from a suggestion." {hero} action={item && kind ? action : undefined} />
  <!-- Paste a build and New build: at the top right on an item; on the landing New build sits in Your builds' head. -->
  {#snippet action()}<button type="button" class="paste" title="Paste a build from anywhere (Nox's Frame, a friend, Discord…), or a Nox's Frame build code: MyOrbiter reads the names" onclick={() => (pasting = true)}><Icon name="import" size={12} /> Paste a build</button><button type="button" class="primary newb" title={item ? `Make a build of your own for ${item.name}, slot by slot` : "Make a build of your own: pick what it's for, then fill it slot by slot"} onclick={newBuild}><Icon name="plus" size={12} /> New build</button>{/snippet}

  {#if item && kind}
    <div class="btabs">
      <div class="tabrow" role="tablist" aria-label="{item.name}'s builds">
        {#each row.tabs as t (t.key)}
          {@const st = countOf(t.shown)}
          {@const tierShown = t.by === "suggested" ? t.key.slice(5) : t.shown.tier.unsure ? "unsure" : t.shown.tier.tier}
          <button type="button" role="tab" class="bt" aria-selected={open === t.key} aria-controls="build-panel" tabindex={open === t.key ? 0 : -1} title={tabTip(t)} onclick={() => (sel = t.key)} onkeydown={tabKey}>
            <b class="bn">{t.name}</b>
            <span class="bs"><span class="tmark t-{tierShown}" aria-hidden="true"><i></i><i></i><i></i></span><span class="by" class:own={t.by === "yours"}>{t.by}</span> · {#if deleted(t.shown)}deleted{:else}<span class="st" class:todo={st.todo > 0} class:ready={!st.todo && !st.unchecked && st.of > 0}>{tabStatus(st)}</span>{/if}</span>
          </button>
        {/each}
        <button type="button" role="tab" class="bt" aria-selected={open === SITES_TAB} aria-controls="build-panel" tabindex={open === SITES_TAB ? 0 : -1} title="What Overframe and Nox's Frame list for {item.name}, and how old a build may be" onclick={() => (sel = SITES_TAB)} onkeydown={tabKey}>
          <b class="bn">{SITES_TAB}</b>
          <span class="bs">{sitesSay}</span>
        </button>
      </div>
      <div class="tabend">
        {#if row.more || allTabs}<button type="button" class="link" aria-expanded={allTabs} title={allTabs ? "Show the first few builds only" : "Show a tab for every build"} onclick={() => (allTabs = !allTabs)}>{allTabs ? "Fewer" : `${row.more} more`}</button>{/if}
        {#if tags.length}<button type="button" class="link" data-card="tags" aria-expanded={tagsOpen || picked.length > 0} title="Show only the builds with the tags you pick" onclick={() => { if (tagsOpen || picked.length) { tagsOpen = false; picked = []; } else tagsOpen = true; }}>{picked.length ? `Tags: ${picked.length}` : "Tags"}</button>{/if}
        <HelpMark part="builds.tabs" />
      </div>
    </div>

    {#if tags.length && (tagsOpen || picked.length)}
      <div transition:reveal><div>
        <div class="tagbar" role="group" aria-label="Show builds tagged">
          {#each tagGroups as g (g.family)}
            <span class="tg"><span class="register">{g.family}</span>{#each g.tags as t (t)}<button type="button" class="tagchip" class:on={picked.includes(t)} aria-pressed={picked.includes(t)} title={picked.includes(t) ? `Showing builds tagged ${t}: click to drop it` : `Show only builds tagged ${t}${picked.length ? " (and the other tags picked)" : ""}`} onclick={() => toggleTag(t)}>{t}</button>{/each}</span>
          {/each}
          {#if picked.length}<button type="button" class="link" title="Show every build again" onclick={() => (picked = [])}>Clear tags</button>{/if}
        </div>
      </div></div>
    {/if}

    <div id="build-panel" role="tabpanel" aria-label={open === SITES_TAB ? SITES_TAB : (tabs.find((t) => t.key === open)?.name ?? "Build")}>
    {#if shown}
      {@const s = shown}
      {#key `${pick}|${open}`}
        <!-- The live suggestion can share its id with a copy saved under it (as saving did before): the copy is the one lit. -->
        <div class="shownbuild" class:fresh={fresh === s.build.id && !open.startsWith("live:")} data-build={open} in:arrive={{ y: 0 }}>
          {#if deleted(s)}<UndoSlot label="Deleted" what={s.build.title ?? "the build"} onundo={() => undo.undo(s.build.id)} />
          {:else}
            <BuildCard {model} shown={s} report={reportFor(s.build)} {wallet} extras={extrasOf(s)} {now}
              onfav={() => fav(s)}
              onedit={() => (editing = { build: s.build.source === "orbiter" && !s.saved ? kept(s) : s.build, copy: !s.saved || s.build.source === "orbiter" })}
              onsave={s.saved || s.copy ? null : () => keep(kept(s))}
              ondelete={s.saved ? () => del(s) : null}
            />
          {/if}
        </div>
      {/key}
    {:else if !tabs.length}
      <div class="empty">
        {#if picked.length}
          <p>No builds for {item.name} tagged {picked.join(" and ")}.</p>
          <div class="eacts"><button type="button" title="Show every build again" onclick={() => (picked = [])}>Clear tags</button></div>
        {:else}
          <p>No builds saved for {item.name} yet: paste one{noxShows && noxListed ? ", open one of Nox's Frame's below" : ""}, or make your own.</p>
          {#if hiddenOld}<p class="dim small">{hiddenOld} older build{hiddenOld === 1 ? " is" : "s are"} hidden for their age.</p>{/if}
          <div class="eacts">
            <button type="button" class="stamp" title="Paste a build from anywhere (Nox's Frame, a friend, Discord…), or a Nox's Frame build code" onclick={() => (pasting = true)}><Icon name="import" size={12} /> Paste a build</button>
            <button type="button" title="Make a build of your own, slot by slot" onclick={() => (editing = { build: blank(), copy: false })}><Icon name="plus" size={12} /> Make one</button>
          </div>
        {/if}
      </div>
    {/if}

    <!-- Drawn while another tab is open too: what it hides for its age is counted on its tab, and a
         build being opened goes on. -->
    <div class="sites" hidden={open !== SITES_TAB}>
      <div class="sitebar">
        <label class="age" title="Builds on other sites older than this are hidden, by their site's date. 0: never hidden. The ones you saved, wherever they are from, and MyOrbiter's never are">
          <span class="register">Hide older than</span>
          <input type="number" min="0" step="30" bind:value={ageText} onchange={setAge} onkeydown={(e) => e.key === "Enter" && setAge()} aria-label="Hide builds older than this many days (0: never)" />
          <span class="register">days</span>
        </label>
        {#if hiddenOld}<button type="button" class="link" aria-pressed={showOld} title={showOld ? "Hide them again" : "Show the builds hidden for their age, this time only"} onclick={() => (showOld = !showOld)}>{showOld ? "Hide old ones" : `${hiddenOld} older hidden: show`}</button>{/if}
        <HelpMark part="builds.sites" />
        <span class="grow"></span>
        <span class="out">
          <button type="button" class="link" title="Find {item.name}'s builds on Overframe, in your browser (MyOrbiter never reads Overframe)" aria-busy={links.isOpening(overframeUrl(item.name))} onclick={() => openUrl(overframeUrl(item!.name))}><Opening url={overframeUrl(item.name)}>Overframe <Icon name="external" size={11} /></Opening></button>
          <button type="button" class="link" title="Open {item.name}'s builds on Nox's Frame in your browser" aria-busy={links.isOpening(noxUrl(item.name, kind, !!recipeItem(item.uniqueName)))} onclick={() => openUrl(noxUrl(item!.name, kind!, !!recipeItem(item!.uniqueName)))}><Opening url={noxUrl(item.name, kind, !!recipeItem(item.uniqueName))}>Nox's Frame <Icon name="external" size={11} /></Opening></button>
        </span>
      </div>

      {#if net.state === "reading" && net.item === pick}
        <p class="netline reading" role="status"><span class="run" aria-hidden="true"></span>Reading {net.labels.join(" and ")}…</p>
      {:else if net.item === pick && net.errors.some((e) => e.source !== NOX_HOST || !noxShows)}
        <p class="netline bad" role="alert">{net.errors.filter((e) => e.source !== NOX_HOST || !noxShows).map((e) => `${e.label} didn't answer (${e.error})`).join("; ")}. <button type="button" class="link" title="Ask again" onclick={() => netTry++}>Try again</button></p>
      {/if}

    {#if noxShows}
      <NoxList nox={noxOfList} {item} catalog={model.catalogByUnique} maxAgeDays={settings.buildsMaxAgeDays} bind:showOld ready={net.item === pick && net.state !== "reading"} readError={noxError} saved={settings.builds} onopen={noxOpen} onshow={noxShow} bind:hidden={noxHidden} bind:count={noxListed} />
    {/if}

    <!-- Overframe: its popular builds from MyOrbiter's bundled copy of its lists (links only, opened
         on overframe.gg), then the Overframe links you saved. -->
    <OverframeList {item} />

    {#if overframeLinks.length}
      <section class="ofr" data-card="overframe" aria-label="Saved from Overframe">
        <div class="hmark"><h2 class="register">Saved from Overframe</h2><HelpMark part="builds.saved-links" /></div>
        <p class="dim small">Overframe's builds open on overframe.gg: MyOrbiter keeps the link only.</p>
        <ul>
          {#each overframeLinks as o (o.build.id)}
            {@const src = o.build.source as { url: string; site: string }}
            <li animate:flip out:leave>
              {#if undo.has(o.build.id)}<UndoSlot label="Deleted" what={o.build.title ?? "the link"} onundo={() => undo.undo(o.build.id)} />
              {:else}
                <span class="ot"><b>{o.build.title ?? "Overframe build"}</b>{#if o.build.author}<span class="dim small"> by {o.build.author}</span>{/if}<span class="dim small"> · {ageLine(o.build, now)}</span></span>
                <button type="button" class="link out" title="Open it on Overframe, in your browser" aria-busy={links.isOpening(src.url)} onclick={() => openUrl(src.url)}><Opening url={src.url}>Open on Overframe <Icon name="external" size={11} /></Opening></button>
                {#if o.saved}<button type="button" class="ib quiet" title="Delete the link (you get a few seconds to undo)" aria-label="Delete the link" onclick={() => undo.hold(o.build.id, () => (settings.builds = removeBuild(settings.builds, o.build.id)))}><Icon name="trash" size={12} /></button>
                {:else}<button type="button" class="link" title="Keep the link with your builds" onclick={() => keep({ ...o.build, importedAt: Date.now() })}>Save link</button>{/if}
              {/if}
            </li>
          {/each}
        </ul>
      </section>
    {/if}
    </div>
    </div>

    {#if recipeItem(item.uniqueName)}<Recipes {model} unique={item.uniqueName} />{/if}
  {:else}
    <!-- Nothing picked: every build of yours against your inventory and every kind to browse, then
         your most built. A wider pane gets more cards and the side plates beside the main ones; a
         narrower one stacks them. -->
    <div class="landing" class:wide={landWide} bind:clientWidth={landW}>
      <!-- Browse by kind drops under Your builds when the table needs the room. -->
      <div class="row fit">
        <YourBuilds groups={yours} {wallet} onopen={openBuild} onitem={choose} onnew={newBuild} />
        <section class="side plate-box" aria-label="Browse by kind">
          <div class="plate-head"><span class="register">Browse by kind</span><HelpMark part="builds.browse-kinds" /></div>
          <ul class="kinds">
            {#each byKind as k (k.slot)}
              <li><button type="button" class:on={browse === k.slot} aria-pressed={browse === k.slot} title="{k.n} {SLOT_LABEL[k.slot].toLowerCase()} take a build, {k.mine} of them yours: list them to pick one" onclick={() => browseKind(k.slot)}>
                <i class="share" style:transform="scaleX({k.n / kindMax})" aria-hidden="true"></i>
                <Kind kind={k.slot} label={SLOT_LABEL[k.slot]} />
                <b class="kn">{k.n}</b>
              </button></li>
            {/each}
          </ul>
        </section>
      </div>
      {#if mostBuilt.length}
        <div class="hmark"><h2 class="register">{startTitle}</h2><HelpMark part="builds.most-built" /></div>
        <div class="row">
          <ul class="cards" style:--n={cardsN} aria-label={startTitle}>
            {#each mostBuilt.slice(0, cardsN) as r (r.unique)}
              <li><button type="button" class="mb" title="Builds for {r.name}" onclick={() => choose(r.unique)}>
                <span class="mbwell picwell"><Art file={model.imageOf(r.name)} size={104} plain alt="" name={r.name} fallback={kindIcon(r.label, r.name) ?? "foundry"} /></span>
                <span class="cap">
                  <span class="mbn mark">{r.name}</span>
                  {#if r.fig != null}<span class="mbf"><b class="mark">{r.fig}</b><span class="register">{r.unit}</span></span>{/if}
                  <span class="register mbk"><Kind kind={r.label} size={12} /></span>
                </span>
              </button></li>
            {/each}
          </ul>
          {#if mostBuilt.length > cardsN}
            <section class="side plate-box" aria-label={alsoTitle}>
              <div class="plate-head"><span class="register">{alsoTitle}</span><HelpMark part="builds.also-built" /></div>
              <ul class="also">
                {#each mostBuilt.slice(cardsN, cardsN + 4) as r (r.unique)}
                  <li><button type="button" title="Builds for {r.name}" onclick={() => choose(r.unique)}>
                    <Thumb file={model.imageOf(r.name)} size={30} />
                    <span class="an"><b>{r.name}</b><span class="register"><Kind kind={r.label} size={11} /></span></span>
                    {#if r.fig != null}<span class="af"><b class="mark">{r.fig}</b><span class="register">{r.unit}</span></span>{/if}
                  </button></li>
                {/each}
              </ul>
            </section>
          {/if}
        </div>
      {/if}
      {#if orphans.length}
        <section class="plate-box orphans" aria-label="Builds for items MyOrbiter doesn't know">
          <div class="plate-head"><span class="register">For items MyOrbiter doesn't know</span></div>
          <p class="dim small">Builds you saved for an item MyOrbiter no longer knows, as a game update can rename or remove one, or for something that takes no build. They are kept as they were: delete the ones you don't need.</p>
          <ul>
            {#each orphans as b (b.id)}
              {@const known = model.catalogByUnique.get(b.item)}
              <li animate:flip out:leave>
                {#if undo.has(b.id)}<UndoSlot label="Deleted" what={b.title ?? "the build"} onundo={() => undo.undo(b.id)} />
                {:else}
                  <span class="ot"><b>{b.title ?? (b.source === "mine" ? "Your build" : b.source === "orbiter" ? "MyOrbiter's suggestion" : "Pasted build")}</b><span class="dim small"> · {known ? `for ${known.name}, which takes no build` : `for an item MyOrbiter no longer knows (${b.item.split("/").pop()})`} · {ageLine(b, now)}</span></span>
                  <button type="button" class="ib quiet" title="Delete it from your builds (you get a few seconds to undo)" aria-label="Delete the build" onclick={() => undo.hold(b.id, () => (settings.builds = removeBuild(settings.builds, b.id)))}><Icon name="trash" size={12} /></button>
                {/if}
              </li>
            {/each}
          </ul>
        </section>
      {/if}
    </div>
  {/if}
</div></div>

{#if pasting && item && kind}<PasteDialog {model} {item} {kind} onsave={(b) => { pasting = false; later(() => keep(b)); }} onclose={() => (pasting = false)} />{/if}
{#if editing && item && kind}<BuildEditor {model} {item} {kind} build={editing.build} copy={editing.copy} onsave={(b, was) => { editing = null; later(() => keep(b, was)); }} onclose={() => (editing = null)} />{/if}

<style>
  /* The hero: what you're building, as the Arsenal shows it, with the three tiers as its tabs. */
  .arsenal { display: grid; gap: .9rem; padding: .9rem 0 .2rem; border-top: 1px solid var(--rule); }
  .find { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem 1rem; }
  .recent { display: flex; flex-wrap: wrap; gap: .3rem; }
  .rc { display: inline-flex; align-items: center; gap: .4rem; padding: .18rem .55rem .18rem .2rem; font-family: var(--face-text); font-size: .8rem; letter-spacing: 0; text-transform: none; color: var(--platinum-dim); }
  .rc:hover:not(:disabled) { color: var(--platinum); }
  .lead { margin: 0; max-width: 72ch; font-size: .88rem; line-height: 1.6; }
  /* The item: its picture, name, kind and what your copy has on one line, the box to find another at its end. */
  .arsenal.one { padding: 0; border-top: 0; }
  .item { display: flex; flex-wrap: wrap; align-items: center; gap: .3rem .9rem; }
  .nm { margin: 0; font-size: 1.9rem; line-height: 1; min-width: 0; overflow-wrap: anywhere; }
  .item > .register { display: inline-flex; align-items: center; }
  .another { flex: 1 1 10rem; min-width: 10rem; max-width: 17rem; margin-left: auto; }
  .yours { margin: 0; display: flex; flex-wrap: wrap; align-items: center; gap: .2rem .9rem; font-size: .82rem; color: var(--platinum-deep); }
  .yours .tag { margin: 0; }
  .yours .on { color: var(--platinum); }
  /* A kitgun chamber: built as a Secondary or a Primary. */
  .as { display: flex; flex-wrap: wrap; align-items: center; gap: .3rem; }
  .as .register { font-size: 11px; margin-right: .3rem; }
  .ask { padding: .18rem .6rem; font-family: var(--face-text); font-size: .78rem; letter-spacing: 0; text-transform: none; color: var(--platinum-dim); }
  .ask.on { color: var(--slab); background: var(--sec); border-color: var(--sec); }
  .ask:focus-visible { outline: 2px solid var(--sec); outline-offset: 2px; }
  .orphans { padding-bottom: .7rem; }
  .orphans ul { list-style: none; margin: .5rem .8rem 0; padding: 0; display: grid; gap: .3rem; }
  .orphans li { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem 1rem; padding: .45rem .7rem; background: var(--plate); border: 1px solid var(--rule); }
  .orphans p { margin: .3rem .8rem 0; max-width: 72ch; }
  .out { display: inline-flex; gap: 1.1rem; }
  .out .link { display: inline-flex; align-items: center; gap: .3rem; font-size: .82rem; }

  /* The builds as tabs: a name over whose it is and what is left; the open one lit beneath in the section's colour. */
  .btabs { display: flex; align-items: flex-end; gap: .4rem .9rem; margin-bottom: .7rem; border-bottom: 1px solid var(--rule); }
  .tabrow { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; gap: 0 .2rem; }
  .tabend { flex: none; display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: .2rem .8rem; padding-bottom: .5rem; }
  .tabend .link { font-size: .8rem; }
  .bt { all: unset; box-sizing: border-box; cursor: pointer; display: grid; gap: .22rem; max-width: 100%; min-width: 0; padding: .45rem .75rem .5rem; margin-bottom: -1px; border-bottom: 2px solid transparent; }
  .bt:hover { background: var(--plate); border-bottom-color: var(--rule-control); }
  .bt[aria-selected="true"] { background: var(--raised); border-bottom-color: var(--sec); }
  .bt:focus-visible { outline: 2px solid var(--sec); outline-offset: -2px; }
  .bn { max-width: 15rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: .9rem; font-weight: 600; line-height: 1.2; color: var(--platinum-dim); }
  .bt[aria-selected="true"] .bn, .bt:hover .bn { color: var(--platinum); }
  .bs { font-size: .76rem; line-height: 1.2; color: var(--platinum-deep); font-variant-numeric: tabular-nums; }
  .by.own { color: var(--sec); }
  .st.todo { color: var(--alert); }
  .st.ready { color: var(--verdigris); }
  /* Little room: tighter, and without the tier's bars, so the usual five tabs stay one row. */
  :global(html[data-room~="lt950"]) .bt { padding-left: .5rem; padding-right: .5rem; }
  :global(html[data-room~="lt950"]) .bs .tmark { display: none; }
  /* The tier as rising bars: one, two, three lit. */
  .tmark { display: inline-flex; align-items: flex-end; gap: 2px; height: .7rem; margin-right: .4rem; }
  .tmark i { width: 3px; background: var(--rule-bright); }
  .tmark i:nth-child(1) { height: 40%; }
  .tmark i:nth-child(2) { height: 70%; }
  .tmark i:nth-child(3) { height: 100%; }
  .t-low i:nth-child(1), .t-medium i:nth-child(-n + 2), .t-high i { background: var(--sec-dim); }
  .bt[aria-selected="true"] :is(.t-low i:nth-child(1), .t-medium i:nth-child(-n + 2), .t-high i) { background: var(--sec); }

  .sitebar { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem 1rem; }
  .age { display: inline-flex; align-items: center; gap: .4rem; }
  .age input { width: 4.6rem; text-align: right; padding: .3rem .45rem; }
  .tagbar { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem 1.2rem; margin: 0 0 .9rem; }
  .tg { display: inline-flex; flex-wrap: wrap; align-items: center; gap: .3rem; }
  .tg .register { font-size: 11px; margin-right: .2rem; }
  .tagchip { padding: .18rem .55rem; font-family: var(--face-text); font-size: .78rem; letter-spacing: 0; text-transform: none; color: var(--platinum-dim); }
  .tagchip.on { color: var(--slab); background: var(--sec); border-color: var(--sec); }
  .tagchip:focus-visible { outline: 2px solid var(--sec); outline-offset: 2px; }
  .netline { display: flex; align-items: center; gap: .6rem; margin: 0 0 .7rem; font-size: .82rem; color: var(--platinum-dim); }
  .netline.bad { color: var(--alert); }
  /* The band runs by transform (app.css, sweep-band), clipped to the bar. */
  .run { position: relative; overflow: hidden; width: 2.4rem; height: 2px; }
  .run::before { content: ""; position: absolute; inset: 0 auto 0 0; width: 40%; background: linear-gradient(90deg, transparent, var(--sec), transparent); animation: sweep-band 900ms linear infinite; }
  @media (prefers-reduced-motion: reduce) { .run { background: var(--sec-dim); } .run::before { display: none; } }

  .ofr { margin-top: var(--course); padding-top: var(--step); border-top: 1px solid var(--rule); }
  .ofr h2 { margin: 0 0 .3rem; color: var(--sec); font-size: .7rem; }
  .ofr .hmark { margin: 0 0 .3rem; }
  .ofr .hmark > h2 { margin: 0; }
  .ofr ul { list-style: none; margin: .5rem 0 0; padding: 0; display: grid; gap: .3rem; }
  .ofr li { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem 1rem; padding: .5rem .75rem; background: var(--plate); border: 1px solid var(--rule); }
  .ot { flex: 1; min-width: 0; }
  .ot b { font-weight: 500; color: var(--platinum); }
  .ot .dim { margin-left: .35em; }
  .ofr .out { display: inline-flex; align-items: center; gap: .3rem; font-size: .82rem; }
  /* Nothing picked: the landing. Two columns (main, side) from a regular pane up; one below. */
  /* One column no wider than the pane, whatever a table in it would like to be. */
  .landing { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--step); margin-top: var(--step); }
  .landing h2 { margin: 0; }
  .row { display: grid; gap: 16px; align-items: start; }
  .landing.wide .row { grid-template-columns: minmax(0, 1fr) 300px; }
  .landing.wide .row > :only-child { grid-column: 1 / -1; }
  /* Your builds and Browse by kind go side by side only while the table's own width fits beside
     300px (and Your builds has at least 38rem); else Browse by kind wraps under, at full width. */
  .landing .row.fit { display: flex; flex-wrap: wrap; }
  .row.fit > :global(.yourb) { flex: 1000 1 auto; width: min-content; min-width: min(100%, 38rem); max-width: 100%; }
  .row.fit > .side { flex: 1 1 300px; }
  .plate-box { background: var(--plate-sheen), var(--plate); border: 1px solid var(--rule); box-shadow: var(--plate-light); min-width: 0; }
  .cards { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); gap: 16px; }
  .mb {
    all: unset; box-sizing: border-box; cursor: pointer; display: grid; width: 100%; min-width: 0;
    background: var(--plate-sheen), var(--plate); border: 1px solid var(--rule); box-shadow: var(--plate-light);
    clip-path: polygon(0 0, calc(100% - 12px) 0, 100% 12px, 100% 100%, 12px 100%, 0 calc(100% - 12px));
  }
  .mb:hover { border-color: var(--rule-bright); }
  .mb:focus-visible { outline: 2px solid var(--sec); outline-offset: -2px; }
  .mbwell { display: grid; place-items: center; height: 150px; margin: 8px 8px 0; }
  /* The caption: a flat bar of the section's colour above it. */
  .cap { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: 4px 12px; padding: 12px 14px 12px; border-top: 2px solid var(--sec); margin-top: 8px; }
  .mbn { font-size: 20px; line-height: 1.05; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--platinum); }
  .mbf { grid-row: span 2; display: grid; justify-items: end; gap: 2px; }
  .mbf b { font-size: 20px; line-height: 1; color: var(--platinum); font-variant-numeric: tabular-nums; }
  .mbf .register { font-size: 11px; }
  .mbk { grid-column: 1; font-size: 11px; min-width: 0; overflow: hidden; }
  .also { list-style: none; margin: 0; padding: 0; }
  .also li + li { border-top: 1px solid var(--rule); }
  .also button { all: unset; box-sizing: border-box; cursor: pointer; width: 100%; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 12px; padding: 10px 14px; min-height: 56px; }
  .also button:hover { background: var(--raised); }
  .also button:focus-visible { outline: 2px solid var(--sec); outline-offset: -2px; }
  .an { display: grid; gap: 2px; min-width: 0; }
  .an b { font-weight: 600; color: var(--platinum); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .an .register { font-size: 11px; }
  /* The figure with its unit under it, as the cards above have it: builds, or Forma. */
  .af { display: grid; justify-items: end; gap: 2px; }
  .af b { font-size: 18px; line-height: 1; color: var(--platinum); font-variant-numeric: tabular-nums; }
  .af .register { font-size: 11px; }
  .newb, .paste { display: inline-flex; align-items: center; gap: .45rem; }
  /* One column beside Your builds, several when it is under it at full width. */
  .kinds { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr)); }
  .kinds li { border-top: 1px solid var(--rule); margin-top: -1px; }
  .kinds button { all: unset; box-sizing: border-box; cursor: pointer; position: relative; width: 100%; display: flex; align-items: center; gap: 12px; height: 36px; padding: 0 14px; color: var(--platinum); }
  /* A flat bar behind each count, its share of the largest kind. */
  .share { position: absolute; inset: 0; transform-origin: left center; background: color-mix(in srgb, var(--sec) 12%, transparent); pointer-events: none; }
  .kinds button > :global(.kind) { position: relative; }
  .kn { position: relative; margin-left: auto; font-family: var(--face-figures); font-variant-numeric: tabular-nums; }
  .kinds button:hover { background: var(--raised); }
  .kinds button.on { box-shadow: inset 2px 0 0 var(--sec); }
  .kinds button:focus-visible { outline: 2px solid var(--sec); outline-offset: -2px; }
  .shownbuild { min-width: 0; }
  .shownbuild.fresh :global(.build) { box-shadow: 0 0 0 1px var(--gold); transition: box-shadow 1s var(--out); }
  .empty { margin-bottom: 1rem; padding: 1.4rem 1.2rem; border: 1px dashed var(--rule-bright); display: grid; gap: .4rem; justify-items: start; }
  .empty p { margin: 0; }
  .eacts { display: flex; gap: .5rem; margin-top: .4rem; }
  .eacts button { display: inline-flex; align-items: center; gap: .35rem; }
</style>
