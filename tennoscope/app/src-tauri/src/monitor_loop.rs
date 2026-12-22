//! The game monitor's run loop: one thread per monitored game, turning the log machine's results
//! into inventory refreshes, reward screens read and the reward overlay shown and hidden. The
//! machine itself, and the log helpers, are in `monitor`.

use super::{
    AccessPolicy, SharedRuntime, apply_outcome, overlay_tauri, refresh_blocking, reward_capture,
    monitor::{
        LogMonitorDiagnostic, MonitorGeneration, MonitorInput, MonitorMachine, TAIL_SCAN,
        build_monitor_input, confirmed_process_observation, inventory_log_path, known_log_path,
        log_tail, monitor_path_changed, spawn_monitor_refresh_task,
    },
    reward_log::{RewardLogEvent, RewardLogMachine},
    reward_observer::{RewardObservation, RewardObserverState},
    reward_ocr::{self, ScreenRewardSource},
    orbiter_bridge::RelicsWatch,
    reward_recognition::{NOT_SURE, RecognitionTiming, RecognizedRewards, RewardRecognition},
};
#[cfg(target_os = "linux")]
use super::monitor::should_close_portal;
use app_core::InventoryRefreshOutcome;
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::{Arc, mpsc},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use tauri::{AppHandle, Emitter};
#[cfg(target_os = "linux")]
use warframe_acquisition::LinuxProc as ProcessObserver;
#[cfg(windows)]
use warframe_acquisition::WindowsProc as ProcessObserver;
use warframe_acquisition::{
    CatalogCache, CatalogIndex, CatalogLoadSource, GameProcess,
    MarketPriceCache, ProcessDiscovery, RelicCatalogCache, RelicCatalogSource, RelicRewardIndex,
    RewardCatalogEntry, WarmOutcome, WfcdCatalogHttp, WfcdRelicCatalogHttp,
};
use warframe_domain::RewardCandidate;

/// Everything whose lifetime is one monitored Warframe process's reward stream.
///
/// The monitor supplies events and application side effects; this session owns the coupled
/// observation, responder-scan and recognition state that must turn over together.
/// Recognition owns the catalog-derived relic pool, background OCR, acceptance and
/// stale-result retirement. The monitor never captures synchronously.
struct RewardSession {
    recognition: RewardRecognition<ScreenRewardSource, fn() -> ScreenRewardSource>,
    observer: RewardObserverState,
    price_cache: MarketPriceCache,
    /// Consecutive background failures and their reason, so routine pre-screen blanks do not
    /// mark health degraded every poll while broken capture still reports immediately.
    degraded_reason: Option<String>,
    degraded_streak: u32,
}

impl RewardSession {
    fn new(
        catalog: Option<CatalogIndex>,
        relics: Option<RelicRewardIndex>,
        rewards: Vec<RewardCatalogEntry>,
        price_cache: MarketPriceCache,
    ) -> Self {
        Self {
            recognition: RewardRecognition::new(
                catalog,
                relics,
                rewards,
                RecognitionTiming::live(),
                ScreenRewardSource::new,
            ),
            observer: RewardObserverState::new(1, 1),
            price_cache,
            degraded_reason: None,
            degraded_streak: 0,
        }
    }

    fn handle_event(
        &mut self,
        event: RewardLogEvent,
        process: Option<GameProcess>,
        shared: &SharedRuntime,
        app: &AppHandle,
    ) {
        match event {
            RewardLogEvent::Closed => self.close(shared, app),
            other => self.observe_event(other, process),
        }
    }

    /// Everything a reward log event does that needs no window or runtime. It reads nothing from
    /// the game's memory in any access mode: the cards come from the screen alone.
    fn observe_event(&mut self, event: RewardLogEvent, process: Option<GameProcess>) {
        match event {
            RewardLogEvent::RewardWindowOpened
            | RewardLogEvent::ResponderExpected { .. }
            | RewardLogEvent::ResponderReceived { .. }
            | RewardLogEvent::Closed => {}
            RewardLogEvent::ResponsesComplete { .. } => {
                // Constraints for the background reader; never captures here.
                // A vanished game has no window to read, so skip stale rosters.
                if process.is_some() {
                    self.recognition.observe(&event);
                }
            }
            RewardLogEvent::BaselineRequested { .. } => {
                if process.is_none() {
                    self.recognition.close();
                    return;
                }
                self.recognition.observe(&event);
                // Price the pool while the mission is still running; the reward screen is
                // minutes away. Warming never blocks event handling.
                let entries = self.recognition.pool_entries();
                spawn_market_price_warm(&entries, &self.price_cache);
            }
            RewardLogEvent::ChoicesReady { .. } => {
                if process.is_none() {
                    return;
                }
                self.recognition.observe(&event);
            }
        }
    }

    fn publish(
        &mut self,
        recognized: RecognizedRewards,
        shared: &SharedRuntime,
        app: &AppHandle,
        now: u64,
        generation: &MonitorGeneration,
    ) {
        let publication = recognized.publication.clone();
        let cards = recognized.cards;
        let elapsed = recognized.elapsed;
        // Only the first publication for this epoch runs; late duplicates and stale
        // delayed effects are declined by the same gate.
        publication.publish(|| {
            let transition = self.observer.observe(cards);
            let mut overlay_notice = None;
            if transition.publish {
                apply_reward_observations(
                    shared,
                    self.recognition.rewards(),
                    &transition.choices,
                    &BTreeMap::new(),
                );
                crate::orbiter_bridge::publish_cards(
                    &transition
                        .choices
                        .iter()
                        .map(|c| c.name.clone())
                        .collect::<Vec<_>>(),
                );
                overlay_notice = overlay_tauri::show_reward_overlay(app, transition.choices.len());
                let _ = app.emit_to("reward-overlay", "reward-updated", ());
                spawn_market_price_fetch(
                    &transition.choices,
                    shared,
                    app,
                    self.recognition.rewards(),
                    &self.price_cache,
                    now,
                    generation,
                );
            }
            if let Ok(mut runtime) = shared.lock() {
                let _ = runtime.core.record_capture_source_ready(
                    "ocr",
                    elapsed.as_millis(),
                    now.to_string(),
                );
                // Read the cards but could not find the window to draw over: on Windows that is
                // exclusive fullscreen, and the player is the only one who can fix it.
                if let Some(notice) = overlay_notice {
                    let _ = runtime.core.record_capture_degraded(notice);
                }
            }
        });
    }

    fn drain_recognition(
        &mut self,
        shared: &SharedRuntime,
        app: &AppHandle,
        now: u64,
        generation: &MonitorGeneration,
    ) {
        // The monitor never captures here; it only drains what the background reader found.
        // A slow capture therefore cannot delay overlay hide, game-gone or the next event.
        let update = self.recognition.poll();
        let had_recognized = update.recognized.is_some();
        if let Some(recognized) = update.recognized {
            self.publish(recognized, shared, app, now, generation);
        }
        if let Some(failure) = update.failure {
            let (reason, streak) = if self.degraded_reason.as_deref() == Some(&failure.reason) {
                self.degraded_streak = self.degraded_streak.saturating_add(1);
                (
                    self.degraded_reason.clone().unwrap_or_default(),
                    self.degraded_streak,
                )
            } else {
                self.degraded_reason = Some(failure.reason.clone());
                self.degraded_streak = 1;
                (failure.reason.clone(), 1)
            };
            // Routine pre-screen blanks only matter after a sustained streak; broken capture
            // reports immediately. Without this gate a baseline set minutes before the screen
            // would mark health degraded every poll while nothing is expected on screen.
            if crate::reward_recognition::poll_failure_is_worth_warning(&reason, streak)
                && let Ok(mut runtime) = shared.lock()
            {
                let _ = runtime
                    .core
                    .record_capture_degraded(format!("Screen capture failed: {reason}"));
            }
        } else if had_recognized || update.hide {
            self.degraded_reason = None;
            self.degraded_streak = 0;
        }
        // The capture signal beats EE.log's delayed shutdown line and prevents a stale overlay.
        if update.hide && self.observer.miss().hide {
            overlay_tauri::hide_reward_overlay(app);
        }
    }

    fn game_gone(&mut self, hide: &dyn Fn()) {
        // Suspend without clearing the pool: a transient process-absent tick must not blind the
        // fissure, since relic baselines are one-shot log lines with no recovery path. The worker
        // drops its source and pauses; recognition resumes against the preserved pool when the
        // process returns. Full clearing is reserved for the log's Closed event.
        self.recognition.suspend();
        if self.observer.miss().hide {
            hide();
        }
    }

    fn resume(&mut self) {
        self.recognition.resume();
    }

    fn close(&mut self, shared: &SharedRuntime, app: &AppHandle) {
        self.recognition.close();
        self.observer.miss();
        // A new screen starts a fresh degraded-health streak; otherwise the next fissure's
        // first routine blank could hit the warning threshold on the previous screen's count.
        self.degraded_reason = None;
        self.degraded_streak = 0;
        overlay_tauri::hide_reward_overlay(app);
        if let Ok(mut runtime) = shared.lock() {
            let _ = runtime.core.apply_reward_candidates(Vec::new());
        }
    }
}

pub(crate) fn run(
    shared: SharedRuntime,
    app: AppHandle,
    policy: AccessPolicy,
    generation: MonitorGeneration,
) {
    debug_assert!(policy.observe_process_presence);
    let procfs = ProcessObserver::new();
    let mut machine = MonitorMachine::new(15);
    let mut reward_log = RewardLogMachine::default();
    // Events from catching up on a mission in progress at attach, handled with the next poll's.
    let mut adopted_reward_events: Vec<RewardLogEvent> = Vec::new();
    let mut announced_process = None;
    let mut tracked_resolution: Option<(u32, Option<PathBuf>)> = None;
    // Survives across missions on purpose: the same relic pools recur all evening, so a price
    // fetched two runs ago is one this run does not have to make.
    let price_cache = shared
        .lock()
        .map(|runtime| runtime.live_prices.clone())
        .unwrap_or_default();
    let catalog = shared
        .lock()
        .ok()
        .and_then(|runtime| load_catalog(&runtime.app_data));
    if let (Some(catalog), Ok(mut runtime)) = (catalog.as_ref(), shared.lock()) {
        // Before enrichment, so the first view it publishes already carries ducat values.
        runtime
            .core
            .set_collection_ducats(Arc::new(catalog.ducat_table()));
        // A clone of the index reward recognition keeps, so a mark and a price never answer
        // from two parses of the catalogue.
        runtime.core.set_mastery_catalog(Arc::new(catalog.clone()));
        let _ = runtime.core.enrich_collection_from_catalog(catalog);
    }
    let reward_catalog = catalog
        .as_ref()
        .map(CatalogIndex::reward_entries)
        .unwrap_or_default();
    // The folder is copied out first: a fetch must not hold the runtime while it waits.
    let app_data = shared.lock().ok().map(|runtime| runtime.app_data.clone());
    let mut relic_tables = RelicTables::new(RelicsWatch::orbiters());
    let relic_catalog = relic_tables.start(app_data.as_deref(), WfcdRelicCatalogHttp::new);
    if let Some(index) = &relic_catalog {
        remember_vaulted_rewards(index);
    }
    let mut reward_session =
        RewardSession::new(catalog, relic_catalog, reward_catalog, price_cache.clone());
    // EE.log reaches us seconds after the events it describes (measured at ~7.5s on 2026-07-27),
    // by which time the fifteen-second reward screen can already be gone. The relic-load signal
    // arrives minutes ahead of the screen though, so it can arm a poller that watches for the cards
    // directly. The closed-set match is its own detector: only the reward screen yields four names
    // from this squad's relic pool.

    while generation.is_current() {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        let discovered = procfs.discover();
        let confirmed_process = confirmed_process_observation(&discovered);
        #[cfg(target_os = "linux")]
        let mut close_portal = false;
        if let Some(process) = confirmed_process
            && process != announced_process
        {
            #[cfg(target_os = "linux")]
            {
                close_portal = should_close_portal(
                    announced_process.map(|process: GameProcess| process.pid()),
                    process.map(|process| process.pid()),
                );
            }
            if let Ok(mut runtime) = shared.lock() {
                runtime.game_running = process.is_some();
                if process.is_some() {
                    let _ = runtime.core.record_game_process_ready();
                }
            }
            announced_process = process;
        }
        // A discovery error is not evidence that Warframe exited. Keep the last confirmed process
        // for reward teardown and event handling until procfs reports an actual absence.
        let process = confirmed_process.unwrap_or(announced_process);
        let (input, log_bytes) = match discovered {
            Ok(None) => {
                // The resolved log belongs to the process that just went: a later game on the
                // same pid (another Wine prefix, after a pid wrap) resolves its own.
                tracked_resolution = None;
                (
                    MonitorInput::absent(now, procfs.launcher_present()),
                    Vec::new(),
                )
            }
            Err(error) => (MonitorInput::error(now, error), Vec::new()),
            Ok(Some(process)) => {
                let path = known_log_path(tracked_resolution.as_ref(), process.pid())
                    .or_else(|| inventory_log_path(process.pid()));
                if monitor_path_changed(tracked_resolution.as_ref(), process.pid(), path.as_deref())
                {
                    log::debug!(
                        "monitor: EE.log path resolution pid={} found={}",
                        process.pid(),
                        path.is_some()
                    );
                    tracked_resolution = Some((process.pid(), path.clone()));
                    if let Some(ref ee_path) = path {
                        if let Ok(mut runtime) = shared.lock() {
                            runtime.last_ee_log_path = Some(ee_path.clone());
                        }
                        // The live tail starts at EOF, so a fissure already in progress when
                        // the app started has no relic lines left for us to see. Fold the recent
                        // tail once, at attach: without the relics it loaded, its reward screen
                        // can't be read.
                        adopted_reward_events =
                            reward_log.adopt_tail(&log_tail(ee_path, TAIL_SCAN));
                    }
                }
                build_monitor_input(&machine, now, process.pid(), path)
            }
        };
        let result = machine.tick(input);
        if result.refresh && policy.acquire_inventory {
            let refresh = Arc::clone(&shared);
            let refresh_generation = generation.clone();
            spawn_monitor_refresh_task(move || {
                if refresh_generation.is_current() {
                    let _ = refresh_blocking(&refresh);
                }
            });
        }
        if policy.acquire_inventory
            && let Some(error) = result.acquisition_health
            && generation.is_current()
        {
            let _ = apply_outcome(
                &shared,
                InventoryRefreshOutcome::acquisition_failed(
                    warframe_acquisition::AcquisitionFailure::from_error(error),
                ),
            );
        }
        if let Some(log_health) = result.log_health
            && let Ok(mut runtime) = shared.lock()
        {
            let _ = match log_health {
                LogMonitorDiagnostic::Ready => runtime.core.record_log_monitor_ready(),
                LogMonitorDiagnostic::Unavailable => {
                    runtime.core.record_log_monitor_idle("Waiting for Warframe")
                }
                LogMonitorDiagnostic::ReadFailed => runtime
                    .core
                    .record_log_monitor_failure("EE.log could not be read"),
            };
        }
        let caught_up = std::mem::take(&mut adopted_reward_events);
        for event in caught_up
            .into_iter()
            .chain(reward_log.observe_bytes(&log_bytes))
        {
            if generation.is_current() {
                reward_session.handle_event(event, process, &shared, &app);
            }
        }
        reward_session.drain_recognition(&shared, &app, now, &generation);
        // Not while a reward screen is up: the pool it is read against stays as it was.
        if !reward_log.reward_window_open()
            && let Some(index) = relic_tables.tick(Instant::now())
        {
            remember_vaulted_rewards(&index);
            reward_session.recognition.replace_relics(index);
        }
        if process.is_none() {
            reward_session.game_gone(&|| overlay_tauri::hide_reward_overlay(&app));
            reward_ocr::clear_latest_matched_rect();
            #[cfg(target_os = "linux")]
            if close_portal && let Err(reason) = reward_capture::portal::PortalCapture::close() {
                log::warn!(
                    "[DEBUG-capture] could not close the screencast session ({reason}); \
                     the screen-sharing indicator may stay lit until this process exits"
                );
            }
        } else {
            // A returning process resumes recognition against the preserved pool; suspend
            // made the absence idempotent, so this is a no-op while already active.
            reward_session.resume();
        }
        let poll_interval = if reward_log.reward_window_open() {
            Duration::from_millis(10)
        } else {
            Duration::from_millis(100)
        };
        std::thread::park_timeout(poll_interval);
    }
    reward_session.close(&shared, &app);
    reward_ocr::clear_latest_matched_rect();
    #[cfg(target_os = "linux")]
    let _ = reward_capture::portal::PortalCapture::close();
    if let Ok(mut runtime) = shared.lock() {
        runtime.game_running = false;
    }
}

fn load_catalog(app_data: &Path) -> Option<CatalogIndex> {
    let cache = CatalogCache::new(app_data.join("catalog"));
    if let Ok(catalog) = cache.load_cached() {
        return Some(catalog.index().clone());
    }
    let source = WfcdCatalogHttp::new().ok()?;
    let now = SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_secs();
    cache
        .load(&source, now)
        .ok()
        .map(|catalog| catalog.index().clone())
}

/// How often orbiter's relic tables are looked at for a change: a file's length and time.
const RELIC_TABLES_CHECK: Duration = Duration::from_secs(5);

/// Where the reward reader's relic tables come from, and what keeps them current.
///
/// orbiter's tables whenever there are any: they follow the official drop tables, where the list
/// TennoScope fetches is a fixed snapshot, so they win however old their file is, and the fixed
/// list is never fetched or stored while they are there. They are read again whenever orbiter
/// writes new ones. Without them the stored list stands in, whatever its age: its address is a
/// pinned commit ([`warframe_acquisition::WFCD_RELICS_JSON_URL`]), so fetching it again returns
/// the same bytes. It is fetched only when none is stored, and orbiter's tables still replace it
/// the moment they turn up.
struct RelicTables {
    orbiter: RelicsWatch,
    /// orbiter's tables are what the reader holds, so a fetch that lands later is dropped.
    from_orbiter: bool,
    checked: Option<Instant>,
    /// A fetch of the fixed list still running.
    fetch: Option<mpsc::Receiver<RelicRewardIndex>>,
}

impl RelicTables {
    fn new(orbiter: RelicsWatch) -> Self {
        Self {
            orbiter,
            from_orbiter: false,
            checked: None,
            fetch: None,
        }
    }

    /// The tables to start from: orbiter's, else the stored list, else none while a fetch of the
    /// fixed list runs. `source` makes the fetch's client; the fetch runs on its own thread.
    fn start<S, E>(
        &mut self,
        app_data: Option<&Path>,
        source: impl FnOnce() -> Result<S, E> + Send + 'static,
    ) -> Option<RelicRewardIndex>
    where
        S: RelicCatalogSource,
    {
        self.checked = Some(Instant::now());
        if let Some(index) = self.orbiters() {
            return Some(index);
        }
        let directory = app_data?.join("catalog");
        if let Ok(stored) = RelicCatalogCache::new(&directory).load_cached() {
            return Some(stored.index().clone());
        }
        self.fetch = Some(spawn_relic_fetch(directory, source));
        None
    }

    /// New tables, when there are some: a fetch that landed, or orbiter's, looked at every
    /// [`RELIC_TABLES_CHECK`].
    fn tick(&mut self, now: Instant) -> Option<RelicRewardIndex> {
        if let Some(fetch) = &self.fetch {
            match fetch.try_recv() {
                Ok(index) => {
                    self.fetch = None;
                    if !self.from_orbiter {
                        log::info!("reward: relic list fetched");
                        return Some(index);
                    }
                }
                Err(mpsc::TryRecvError::Disconnected) => self.fetch = None,
                Err(mpsc::TryRecvError::Empty) => {}
            }
        }
        if self
            .checked
            .is_some_and(|checked| now.saturating_duration_since(checked) < RELIC_TABLES_CHECK)
        {
            return None;
        }
        self.checked = Some(now);
        self.orbiters()
    }

    /// orbiter's tables, when they changed and read as a relic list with rewards.
    fn orbiters(&mut self) -> Option<RelicRewardIndex> {
        let bytes = self.orbiter.changed()?;
        let index = RelicRewardIndex::from_wfcd_json(&bytes)
            .ok()
            .filter(|index| index.reward_names().next().is_some())?;
        self.from_orbiter = true;
        log::info!("reward: relic tables from orbiter");
        Some(index)
    }
}

/// Fetch the relic list and store it, off the monitor's thread. Sends the list only when it came
/// from the network: a failed fetch hands nothing over and stores nothing, and the next start
/// tries again.
fn spawn_relic_fetch<S, E>(
    directory: PathBuf,
    source: impl FnOnce() -> Result<S, E> + Send + 'static,
) -> mpsc::Receiver<RelicRewardIndex>
where
    S: RelicCatalogSource,
{
    let (sender, receiver) = mpsc::channel();
    std::thread::spawn(move || {
        let Ok(source) = source() else {
            return;
        };
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        if let Ok(load) = RelicCatalogCache::new(directory).load(&source, now)
            && load.source() == CatalogLoadSource::Network
        {
            let _ = sender.send(load.index().clone());
        }
    });
    receiver
}

/// Fetch platinum prices without blocking the overlay.
///
/// Ducats cannot rank relic rewards on their own, since most commons share a value; platinum is
/// what separates them. But the cards matter more than their prices, and the reward screen only
/// lives for fifteen seconds, so the overlay goes up first and the prices land when they land. The
/// cards render an em dash until then.
// Seven thread inputs (choices, runtime, window, catalog, cache, clock and generation);
// bundling them would hide that shape behind a struct built once.
#[allow(clippy::too_many_arguments)]
fn spawn_market_price_fetch(
    choices: &[RewardObservation],
    shared: &SharedRuntime,
    app: &AppHandle,
    reward_catalog: &[RewardCatalogEntry],
    price_cache: &MarketPriceCache,
    now: u64,
    generation: &MonitorGeneration,
) {
    let names = choices.to_vec();
    let price_cache = price_cache.clone();
    let app = app.clone();
    spawn_market_price_worker(
        names,
        Arc::clone(shared),
        reward_catalog.to_vec(),
        now,
        generation.clone(),
        move |choices| {
            // Anything the pool warmed while the mission was still running is already here, so the
            // common case does no requests at all and the overlay never shows a dash. Only a reward
            // the warm pass missed (a pool that never loaded, an API that was down then) is
            // fetched now, and it is fetched with no gap because the screen is already up.
            let mut prices = choices
                .iter()
                .filter_map(|choice| Some((choice.name.clone(), price_cache.get(&choice.name)?)))
                .collect::<BTreeMap<_, _>>();
            let missing = prices_to_fetch(choices, &prices);
            let mut outcome = WarmOutcome::default();
            if !missing.is_empty()
                && let Some(market) = warframe_acquisition::WarframeMarketHttp::new()
            {
                outcome = price_cache.warm(&market, &missing, Duration::ZERO);
                for name in missing {
                    if let Some(price) = price_cache.get(&name) {
                        prices.insert(name, price);
                    }
                }
            }
            // An oversize response is worth saying even when the cache carried the screen, because
            // it stops every future price and nothing else would report it. An empty screen with no
            // failure to name means no request was made at all.
            let failure = outcome.failure().or_else(|| {
                prices
                    .is_empty()
                    .then_some("warframe.market pricing is unavailable for these rewards")
            });
            // orbiter scores the cards with the same live prices the overlay shows.
            crate::orbiter_bridge::publish_card_prices(
                &choices.iter().map(|c| c.name.clone()).collect::<Vec<_>>(),
                &prices,
            );
            (prices, failure)
        },
        move || {
            let _ = app.emit_to("reward-overlay", "reward-updated", ());
        },
    );
}

/// The cards whose price is still to be asked for. A card read as not sure names no item, so
/// nothing is asked about it.
fn prices_to_fetch(choices: &[RewardObservation], prices: &BTreeMap<String, u32>) -> Vec<String> {
    choices
        .iter()
        .filter(|choice| choice.name != NOT_SURE && !prices.contains_key(&choice.name))
        .map(|choice| choice.name.clone())
        .collect()
}

// Seven inputs plus the fetch/emit closures; see the fetch above.
#[allow(clippy::too_many_arguments)]
fn spawn_market_price_worker<Fetch, Emit>(
    choices: Vec<RewardObservation>,
    shared: SharedRuntime,
    reward_catalog: Vec<RewardCatalogEntry>,
    now: u64,
    generation: MonitorGeneration,
    fetch: Fetch,
    emit: Emit,
) -> std::thread::JoinHandle<()>
where
    Fetch: FnOnce(&[RewardObservation]) -> (BTreeMap<String, u32>, Option<&'static str>)
        + Send
        + 'static,
    Emit: FnOnce() + Send + 'static,
{
    std::thread::spawn(move || {
        let (prices, failure) = fetch(&choices);
        // Delayed prices are gated by the monitor generation alone, as before: the initial
        // overlay publication already consumed the single-use epoch token, so reusing it here
        // would decline every delayed price update.
        generation.publish(|| {
            if let Some(failure) = failure
                && let Ok(mut runtime) = shared.lock()
            {
                let _ = runtime.core.record_market_degraded(failure);
            }
            if prices.is_empty() {
                return;
            }
            apply_reward_observations(&shared, &reward_catalog, &choices, &prices);
            if let Ok(mut runtime) = shared.lock() {
                let _ = runtime
                    .core
                    .record_market_ready(prices.len(), now.to_string());
            }
            emit();
        });
    })
}

/// Price the whole relic pool while the mission is still being played.
///
/// The pool is known when the relics load and the reward screen is minutes away, so there is time
/// to be unhurried and polite about it. Doing this later, when the cards are actually on screen,
/// is what made every card show a dash for the first seconds of a fifteen-second window.
fn spawn_market_price_warm(pool: &[RewardCatalogEntry], price_cache: &MarketPriceCache) {
    let names = pool
        .iter()
        .map(|entry| entry.name.clone())
        .collect::<Vec<_>>();
    if names.is_empty() {
        return;
    }
    let price_cache = price_cache.clone();
    std::thread::spawn(move || {
        if let Some(market) = warframe_acquisition::WarframeMarketHttp::new() {
            price_cache.warm(&market, &names, warframe_acquisition::MARKET_MIN_GAP);
        }
    });
}

/// Rewards that only vaulted relics drop, from the relic catalog the session loaded. Kept apart
/// from the runtime so the card builder can read it without threading the index through every
/// caller; empty (nothing marked) until a catalog loads.
static VAULTED_REWARDS: std::sync::RwLock<std::collections::BTreeSet<String>> =
    std::sync::RwLock::new(std::collections::BTreeSet::new());

fn remember_vaulted_rewards(index: &RelicRewardIndex) {
    if let Ok(mut vaulted) = VAULTED_REWARDS.write() {
        vaulted.clone_from(index.vaulted_rewards());
    }
}

fn reward_is_vaulted(name: &str) -> bool {
    VAULTED_REWARDS
        .read()
        .map(|vaulted| vaulted.contains(name.trim()))
        .unwrap_or(false)
}

fn apply_reward_observations(
    shared: &SharedRuntime,
    catalog: &[RewardCatalogEntry],
    observations: &[RewardObservation],
    prices: &BTreeMap<String, u32>,
) {
    let Ok(mut runtime) = shared.lock() else {
        return;
    };
    let Ok(view) = runtime.core.current_view() else {
        return;
    };
    // One snapshot per publish, so two cards of one item cannot disagree. Taken only while marks
    // are on; a failed lookup costs the cards nothing rather than leaving one half-joined.
    let marks = runtime
        .preferences
        .mastery_marks
        .then(|| runtime.core.mastery_view().ok())
        .flatten();
    let candidates = observations
        .iter()
        .filter_map(|observation| {
            let ducats = catalog
                .iter()
                .find(|entry| {
                    warframe_acquisition::reward_name_matches(&entry.name, &observation.name)
                })
                .map_or(0, |entry| entry.ducats);
            let owned = view
                .collection()
                .items()
                .iter()
                .find(|item| {
                    warframe_acquisition::holding_matches_reward(item.name(), &observation.name)
                })
                .map_or(0, |item| item.quantity());
            RewardCandidate::new(
                &observation.name,
                prices.get(&observation.name).copied().unwrap_or(0),
                ducats,
                owned,
                marks
                    .as_ref()
                    .and_then(|marks| marks.reward_mark(&observation.name)),
                observation.confidence,
            )
            .ok()
            .map(|candidate| {
                candidate
                    .with_vaulted(reward_is_vaulted(&observation.name))
                    .with_set(
                        marks
                            .as_ref()
                            .and_then(|marks| marks.set_view(&observation.name)),
                    )
            })
        })
        .collect();
    let _ = runtime.core.apply_reward_candidates(candidates);
}

#[cfg(test)]
mod tests {
    use super::*;
    use local_store::SnapshotMeta;
    use std::sync::atomic::{AtomicU64, Ordering};
    use warframe_acquisition::MasteryFacts;
    use warframe_domain::{
        CatalogItem, Category, InventoryEntry, InventorySnapshot, ItemId, MasteryMark,
    };

    /// Bit 55 of a page's `/proc/self/pagemap` entry: written since the last `clear_refs` reset.
    #[cfg(target_os = "linux")]
    fn soft_dirty(address: usize) -> Option<bool> {
        use std::io::{Read, Seek, SeekFrom};
        let mut pagemap = std::fs::File::open("/proc/self/pagemap").ok()?;
        pagemap
            .seek(SeekFrom::Start((address as u64 / 4096) * 8))
            .ok()?;
        let mut entry = [0u8; 8];
        pagemap.read_exact(&mut entry).ok()?;
        Some(u64::from_le_bytes(entry) >> 55 & 1 == 1)
    }

    /// A reward screen reads nothing from the game's memory and writes nothing to its process in
    /// any access mode. The stand-in game here is the test process itself, and the write that
    /// used to happen is the Linux `clear_refs` reset, which is visible in a page's soft-dirty bit.
    #[cfg(target_os = "linux")]
    #[test]
    fn reward_screen_events_never_touch_the_game_process() {
        let mut page = vec![0u8; 3 * 4096];
        let offset = (4096 - page.as_ptr() as usize % 4096) % 4096;
        let address = page.as_ptr() as usize + offset;
        let dirty = |page: &mut Vec<u8>| {
            page[offset] = page[offset].wrapping_add(1);
            std::hint::black_box(&page);
            soft_dirty(address)
        };
        let game = GameProcess::new(std::process::id());

        // Control: the reset the monitor used to issue (the Linux adapter no longer has it), written
        // here to this test process's own `clear_refs`, clears the bit, so the check below can fail.
        if dirty(&mut page) != Some(true) {
            eprintln!("soft-dirty tracking is not available here; skipping");
            return;
        }
        std::fs::write("/proc/self/clear_refs", "4").expect("reset the test process's soft-dirty bits");
        assert_eq!(soft_dirty(address), Some(false), "control reset had no effect");

        let mut session = RewardSession::new(None, None, Vec::new(), MarketPriceCache::default());
        assert_eq!(dirty(&mut page), Some(true));
        for event in [
            RewardLogEvent::RewardWindowOpened,
            RewardLogEvent::ResponderExpected {
                identity: "remote-a".to_owned(),
            },
            RewardLogEvent::ResponderReceived {
                identity: "remote-a".to_owned(),
                is_local: false,
            },
            RewardLogEvent::ResponderReceived {
                identity: "local".to_owned(),
                is_local: true,
            },
        ] {
            session.observe_event(event, Some(game));
        }
        assert_eq!(
            soft_dirty(address),
            Some(true),
            "a reward screen event reset the game's soft-dirty bits"
        );
    }

    /// Delayed market prices are gated by the monitor generation alone: a retired generation
    /// must not mutate reward candidates, market health, or emit updates.
    #[test]
    fn retired_generation_rejects_detached_price_worker_effects() {
        let directory = tempfile::tempdir().expect("temporary runtime");
        let shared = crate::tests::test_runtime(directory.path());
        let current = Arc::new(AtomicU64::new(0));
        let generation = MonitorGeneration::new(16, current);
        let (fetch_started_tx, fetch_started_rx) = std::sync::mpsc::channel();
        let (release_fetch_tx, release_fetch_rx) = std::sync::mpsc::channel();
        let emitted = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let worker_emitted = Arc::clone(&emitted);

        let worker = spawn_market_price_worker(
            vec![RewardObservation::certain("Forma Blueprint")],
            Arc::clone(&shared),
            vec![RewardCatalogEntry {
                name: "Forma Blueprint".to_owned(),
                ducats: 25,
            }],
            123,
            generation.clone(),
            move |_| {
                fetch_started_tx.send(()).expect("report fetch completion");
                release_fetch_rx.recv().expect("release price worker");
                (
                    BTreeMap::from([("Forma Blueprint".to_owned(), 12)]),
                    Some("delayed market failure"),
                )
            },
            move || {
                worker_emitted.fetch_add(1, Ordering::AcqRel);
            },
        );
        fetch_started_rx
            .recv_timeout(Duration::from_secs(1))
            .expect("price worker reaches delayed publication");

        generation.request_stop();
        release_fetch_tx.send(()).expect("release price worker");
        worker.join().expect("price worker exits");

        let runtime = shared.lock().expect("runtime");
        let view = runtime.core.current_view().expect("view builds");
        assert!(
            view.reward().cards().is_empty(),
            "a retired price worker mutated the reward candidates"
        );
        assert_eq!(
            view.health().market().message(),
            "warframe.market pricing idle; nothing to price yet",
            "a retired price worker mutated market health"
        );
        assert_eq!(
            emitted.load(Ordering::Acquire),
            0,
            "a retired price worker emitted reward-updated"
        );
    }
    #[test]
    fn retiring_generation_waits_for_in_flight_publication() {
        let current = Arc::new(AtomicU64::new(0));
        let generation = MonitorGeneration::new(16, current);
        let worker_generation = generation.clone();
        let (entered_tx, entered_rx) = std::sync::mpsc::channel();
        let (release_tx, release_rx) = std::sync::mpsc::channel();
        let worker = std::thread::spawn(move || {
            worker_generation.publish(|| {
                entered_tx.send(()).expect("report publication start");
                release_rx.recv().expect("release publication");
            })
        });
        entered_rx
            .recv_timeout(Duration::from_secs(1))
            .expect("publication starts");

        let retiring_generation = generation.clone();
        let (retired_tx, retired_rx) = std::sync::mpsc::channel();
        let retire = std::thread::spawn(move || {
            retiring_generation.request_stop();
            retired_tx.send(()).expect("report retirement");
        });
        assert!(
            retired_rx.recv_timeout(Duration::from_millis(20)).is_err(),
            "retirement returned while a reward publication was still mutating runtime state"
        );

        release_tx.send(()).expect("release publication");
        retired_rx
            .recv_timeout(Duration::from_secs(1))
            .expect("retirement completes after publication");
        assert!(worker.join().expect("publication worker exits"));
        retire.join().expect("retirement worker exits");
    }

    #[test]
    fn retired_generation_rejects_delayed_reward_publication() {
        let current = Arc::new(AtomicU64::new(0));
        let generation = MonitorGeneration::new(17, Arc::clone(&current));
        let published = std::cell::Cell::new(false);

        assert!(generation.publish(|| published.set(true)));
        assert!(published.replace(false));

        current.fetch_add(1, Ordering::AcqRel);
        generation.request_stop();
        assert!(!generation.publish(|| published.set(true)));
        assert!(
            !published.get(),
            "a retired monitor must not publish a delayed price fetch"
        );
    }

    /// The smallest catalogue that still exercises every mark the ledger can return: a
    /// blueprint, a blade two builds need, and a handle.
    const GUANDAO_JSON: &str = r#"[{"uniqueName": "/Lotus/Weapons/Tenno/Melee/Polearms/GuandaoPrime",
  "name": "Guandao Prime", "category": "Melee", "type": "Melee", "masterable": true,
  "tradable": false, "masteryReq": 12, "maxLevelCap": 30, "components": [
  {"uniqueName": "/Lotus/Types/Recipes/Weapons/GuandaoPrimeBlueprint", "name": "Blueprint",
   "itemCount": 1, "tradable": true, "ducats": 45, "imageName": "blueprint.png"},
  {"uniqueName": "/Lotus/Types/Recipes/Weapons/WeaponParts/GuandaoPrimeBlade", "name": "Blade",
   "itemCount": 2, "tradable": true, "ducats": 15, "imageName": "GenericWeaponPrimeBlade.png"},
  {"uniqueName": "/Lotus/Types/Recipes/Weapons/WeaponParts/GuandaoPrimeHandle", "name": "Handle",
   "itemCount": 1, "tradable": true, "ducats": 100, "imageName": "GenericWeaponPrimeHandle.png"}]}]"#;

    fn guandao_catalog() -> CatalogIndex {
        CatalogIndex::from_wfcd_json(GUANDAO_JSON.as_bytes()).expect("Guandao catalogue parses")
    }

    /// A runtime whose core holds the Guandao recipes; each test sets the facts and preference
    /// a mark is built on. The directory comes back too, because the store lives in it.
    fn mastery_runtime() -> (tempfile::TempDir, SharedRuntime) {
        let directory = tempfile::tempdir().expect("temporary runtime");
        let shared = crate::tests::test_runtime(directory.path());
        shared
            .lock()
            .expect("runtime")
            .core
            .set_mastery_catalog(Arc::new(guandao_catalog()));
        (directory, shared)
    }

    /// A reward card carries its set only while marks are on, and one publish reads one
    /// snapshot, so two cards of the same item never disagree.
    #[test]
    fn reward_cards_carry_mastery_marks_only_while_the_preference_is_on() {
        let (_directory, shared) = mastery_runtime();
        let observation = RewardObservation::certain("Guandao Prime Blade");
        let mark = |shared: &SharedRuntime| {
            shared
                .lock()
                .expect("runtime")
                .core
                .current_view()
                .expect("view builds")
                .reward()
                .cards()
                .first()
                .expect("the observation became a card")
                .mastery
                .clone()
        };
        shared
            .lock()
            .expect("runtime")
            .core
            .set_mastery_facts(MasteryFacts::default());

        apply_reward_observations(
            &shared,
            &[],
            std::slice::from_ref(&observation),
            &BTreeMap::new(),
        );
        assert!(
            matches!(mark(&shared), Some(MasteryMark::Unmastered { .. })),
            "live facts name the set the blade belongs to"
        );

        shared.lock().expect("runtime").preferences.mastery_marks = false;
        apply_reward_observations(
            &shared,
            &[],
            std::slice::from_ref(&observation),
            &BTreeMap::new(),
        );
        assert_eq!(
            mark(&shared),
            None,
            "marks switched off leave the card as it was before the feature existed"
        );
    }

    /// The collection keeps built Forma beside Forma blueprints, and a built Ash Prime beside its
    /// blueprint. A slip's held count accepted the blueprint trim, so whichever came first by path
    /// answered for the reward: a Forma Blueprint slip read "Owned ×2" over eleven held blueprints
    /// and two built Forma (2026-10-02).
    #[test]
    fn a_reward_card_counts_the_reward_and_not_what_it_builds() {
        let directory = tempfile::tempdir().expect("temporary runtime");
        let shared = crate::tests::test_runtime(directory.path());
        let held = |path: &str, name: &str, category: Category, quantity: u32| {
            InventoryEntry::new(
                CatalogItem::new(ItemId::new(path).expect("item id"), name, category)
                    .expect("catalog item"),
                quantity,
            )
        };
        shared
            .lock()
            .expect("runtime")
            .core
            .apply_inventory_snapshot(
                InventorySnapshot::coherent(vec![
                    held(
                        "/Lotus/Powersuits/Ninja/AshPrime",
                        "Ash Prime",
                        Category::Frame,
                        1,
                    ),
                    held(
                        "/Lotus/Types/Items/MiscItems/Forma",
                        "Forma",
                        Category::Resource,
                        2,
                    ),
                    held(
                        "/Lotus/Types/Recipes/Components/FormaBlueprint",
                        "Forma Blueprint",
                        Category::Blueprint,
                        11,
                    ),
                ])
                .expect("collection"),
                SnapshotMeta::fake("saved").expect("meta"),
            )
            .expect("snapshot applies");

        apply_reward_observations(
            &shared,
            &[],
            &[
                RewardObservation::certain("Forma Blueprint"),
                RewardObservation::certain("2X Forma Blueprint"),
                RewardObservation::certain("Ash Prime Blueprint"),
            ],
            &BTreeMap::new(),
        );

        let owned = shared
            .lock()
            .expect("runtime")
            .core
            .current_view()
            .expect("view builds")
            .reward()
            .cards()
            .iter()
            .map(|card| (card.name.clone(), card.owned))
            .collect::<Vec<_>>();
        assert_eq!(
            owned,
            [
                ("Forma Blueprint".to_owned(), 11),
                ("2X Forma Blueprint".to_owned(), 11),
                ("Ash Prime Blueprint".to_owned(), 0),
            ]
        );
    }

    #[test]
    fn a_card_read_as_not_sure_is_never_priced() {
        let prices = BTreeMap::from([("Forma Blueprint".to_owned(), 5)]);
        let choices = [
            RewardObservation::certain("Forma Blueprint"),
            RewardObservation {
                name: NOT_SURE.to_owned(),
                confidence: 0.7,
            },
            RewardObservation::certain("Lex Prime Barrel"),
        ];
        assert_eq!(prices_to_fetch(&choices, &prices), ["Lex Prime Barrel"]);
    }

    mod relic_tables {
        use super::super::*;
        use std::{
            fs,
            sync::atomic::{AtomicUsize, Ordering},
        };
        use warframe_acquisition::CatalogFetch;

        /// A relic list in WFCD's shape whose one relic drops `reward`.
        fn list(reward: &str) -> Vec<u8> {
            format!(
                r#"[{{"uniqueName": "/Lotus/Types/Game/Projections/T1VoidProjectionA1Bronze", "name": "Lith A1 Intact", "vaulted": false,
                    "rewards": [{{"rarity": "Rare", "chance": 2, "item": {{"name": "{reward}"}}}}]}}]"#
            )
            .into_bytes()
        }

        fn names(index: &RelicRewardIndex) -> Vec<String> {
            index.reward_names().map(str::to_owned).collect()
        }

        /// The fixed list, as a source that counts its fetches.
        struct Fixed {
            bytes: Vec<u8>,
            fetches: Arc<AtomicUsize>,
        }

        impl RelicCatalogSource for Fixed {
            fn fetch(&self) -> Result<Vec<u8>, CatalogFetch> {
                self.fetches.fetch_add(1, Ordering::SeqCst);
                Ok(self.bytes.clone())
            }
        }

        fn fixed(
            bytes: Vec<u8>,
            fetches: &Arc<AtomicUsize>,
        ) -> impl FnOnce() -> Result<Fixed, ()> + Send + 'static {
            let fetches = Arc::clone(fetches);
            move || Ok(Fixed { bytes, fetches })
        }

        fn now() -> u64 {
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("clock")
                .as_secs()
        }

        /// Store `bytes` as the relic list, fetched at `fetched_unix`.
        fn store(app_data: &Path, bytes: Vec<u8>, fetched_unix: u64) {
            let fetches = Arc::new(AtomicUsize::new(0));
            let source = fixed(bytes, &fetches)().expect("source");
            RelicCatalogCache::new(app_data.join("catalog"))
                .load(&source, fetched_unix)
                .expect("stored");
        }

        /// The next tables `tick` hands over, waiting out the fetch thread. `clock` moves on by
        /// the check spacing at every tick, so each one looks at orbiter's file.
        fn next_tables(tables: &mut RelicTables, clock: &mut Instant) -> RelicRewardIndex {
            let deadline = Instant::now() + Duration::from_secs(10);
            loop {
                *clock += RELIC_TABLES_CHECK;
                if let Some(index) = tables.tick(*clock) {
                    return index;
                }
                assert!(Instant::now() < deadline, "no new relic tables");
                std::thread::sleep(Duration::from_millis(5));
            }
        }

        /// One tick, with the check spacing gone by.
        fn tick_later(tables: &mut RelicTables, clock: &mut Instant) -> Option<RelicRewardIndex> {
            *clock += RELIC_TABLES_CHECK;
            tables.tick(*clock)
        }

        fn watch(runtime: &Path) -> RelicsWatch {
            RelicsWatch::in_dir(Some(runtime.to_path_buf()))
        }

        #[test]
        fn a_stored_list_of_any_age_is_taken_and_not_fetched_again() {
            // The fixed list's address is a pinned commit: fetching it again, however long ago
            // it was stored, would bring back the same bytes.
            for fetched in [now() - 60, now() - 30 * 24 * 3600, now() + 3600] {
                let runtime = tempfile::tempdir().expect("runtime");
                let app_data = tempfile::tempdir().expect("app data");
                store(app_data.path(), list("Lex Prime Barrel"), fetched);
                let fetches = Arc::new(AtomicUsize::new(0));
                let mut tables = RelicTables::new(watch(runtime.path()));
                let index = tables
                    .start(
                        Some(app_data.path()),
                        fixed(list("Gyre Prime Blueprint"), &fetches),
                    )
                    .expect("the stored list");
                assert_eq!(names(&index), ["Lex Prime Barrel"]);
                assert!(tables.fetch.is_none(), "no fetch behind a stored list");
                let mut clock = Instant::now();
                assert!(tick_later(&mut tables, &mut clock).is_none());
                assert_eq!(fetches.load(Ordering::SeqCst), 0);
            }
        }

        #[test]
        fn orbiters_tables_win_over_a_newer_stored_list_and_nothing_is_fetched() {
            let runtime = tempfile::tempdir().expect("runtime");
            let app_data = tempfile::tempdir().expect("app data");
            let orbiter = runtime.path().join(crate::orbiter_bridge::RELICS_FILE);
            fs::write(&orbiter, list("Kullervo Prime Blueprint")).expect("orbiter's tables");
            // Written a week ago, where the stored fixed list was fetched just now.
            fs::File::options()
                .write(true)
                .open(&orbiter)
                .and_then(|file| {
                    file.set_modified(SystemTime::now() - Duration::from_secs(7 * 24 * 3600))
                })
                .expect("old file time");
            store(app_data.path(), list("Lex Prime Barrel"), now());
            let generation = app_data.path().join("catalog/relic-generation.json");
            let stored = fs::read(&generation).expect("stored list");

            let fetches = Arc::new(AtomicUsize::new(0));
            let mut tables = RelicTables::new(watch(runtime.path()));
            let index = tables
                .start(
                    Some(app_data.path()),
                    fixed(list("Lex Prime Barrel"), &fetches),
                )
                .expect("tables");
            assert_eq!(names(&index), ["Kullervo Prime Blueprint"]);
            assert!(tables.fetch.is_none(), "no fetch while orbiter's tables are there");
            assert_eq!(fetches.load(Ordering::SeqCst), 0);
            assert_eq!(fs::read(&generation).unwrap(), stored, "nothing stored");
        }

        #[test]
        fn with_nothing_stored_the_list_is_fetched_stored_and_handed_over() {
            let runtime = tempfile::tempdir().expect("runtime");
            let app_data = tempfile::tempdir().expect("app data");
            let fetches = Arc::new(AtomicUsize::new(0));
            let mut tables = RelicTables::new(watch(runtime.path()));
            let start = tables.start(
                Some(app_data.path()),
                fixed(list("Gyre Prime Blueprint"), &fetches),
            );
            assert!(start.is_none(), "nothing to read from until the fetch lands");
            let mut clock = Instant::now();
            assert_eq!(
                names(&next_tables(&mut tables, &mut clock)),
                ["Gyre Prime Blueprint"]
            );
            assert_eq!(fetches.load(Ordering::SeqCst), 1);
            let stored = RelicCatalogCache::new(app_data.path().join("catalog"))
                .load_cached()
                .expect("stored again");
            assert_eq!(names(stored.index()), ["Gyre Prime Blueprint"]);
            assert!(now() - stored.fetched_unix() < 60, "stored as fetched now");
        }

        /// The network down: every fetch fails.
        struct Down(Arc<AtomicUsize>);

        impl RelicCatalogSource for Down {
            fn fetch(&self) -> Result<Vec<u8>, CatalogFetch> {
                self.0.fetch_add(1, Ordering::SeqCst);
                Err(CatalogFetch::Unavailable)
            }
        }

        #[test]
        fn a_failed_fetch_hands_nothing_over_and_stores_nothing() {
            let runtime = tempfile::tempdir().expect("runtime");
            let app_data = tempfile::tempdir().expect("app data");
            let fetches = Arc::new(AtomicUsize::new(0));
            let counted = Arc::clone(&fetches);
            let mut tables = RelicTables::new(watch(runtime.path()));
            let start = tables.start(Some(app_data.path()), move || {
                Ok::<_, ()>(Down(counted))
            });
            assert!(start.is_none());
            let fetch = tables.fetch.take().expect("a fetch behind it");
            assert!(
                fetch.recv_timeout(Duration::from_secs(10)).is_err(),
                "a failed fetch hands nothing over"
            );
            assert_eq!(fetches.load(Ordering::SeqCst), 1);
            assert!(
                !app_data.path().join("catalog/relic-generation.json").exists(),
                "nothing stored"
            );
        }

        #[test]
        fn orbiters_tables_are_read_again_when_they_change() {
            let runtime = tempfile::tempdir().expect("runtime");
            let app_data = tempfile::tempdir().expect("app data");
            store(app_data.path(), list("Lex Prime Barrel"), now());
            let fetches = Arc::new(AtomicUsize::new(0));
            let mut tables = RelicTables::new(watch(runtime.path()));
            // Started before orbiter wrote its tables: the stored list, so no fetch.
            let index = tables
                .start(
                    Some(app_data.path()),
                    fixed(list("Lex Prime Barrel"), &fetches),
                )
                .expect("stored list");
            assert_eq!(names(&index), ["Lex Prime Barrel"]);
            let mut clock = Instant::now();
            assert!(tick_later(&mut tables, &mut clock).is_none(), "nothing new yet");

            let orbiter = runtime.path().join(crate::orbiter_bridge::RELICS_FILE);
            fs::write(&orbiter, list("Kullervo Prime Blueprint")).unwrap();
            assert!(
                tables.tick(clock + RELIC_TABLES_CHECK / 2).is_none(),
                "looked at only every few seconds"
            );
            assert_eq!(
                names(&next_tables(&mut tables, &mut clock)),
                ["Kullervo Prime Blueprint"]
            );

            // The same tables written again (orbiter's next start) are not taken up again.
            fs::write(&orbiter, list("Kullervo Prime Blueprint")).unwrap();
            assert!(tick_later(&mut tables, &mut clock).is_none());
            // New ones are; a file that doesn't read, or none, leaves the last ones in place.
            fs::write(&orbiter, list("Rauta Prime Blueprint")).unwrap();
            assert_eq!(
                names(&next_tables(&mut tables, &mut clock)),
                ["Rauta Prime Blueprint"]
            );
            fs::write(&orbiter, b"{not a list").unwrap();
            assert!(tick_later(&mut tables, &mut clock).is_none());
            fs::remove_file(&orbiter).unwrap();
            assert!(tick_later(&mut tables, &mut clock).is_none());
            assert_eq!(fetches.load(Ordering::SeqCst), 0);
        }

        #[test]
        fn a_fetch_that_lands_after_orbiters_tables_is_dropped() {
            let runtime = tempfile::tempdir().expect("runtime");
            let app_data = tempfile::tempdir().expect("app data");
            let fetches = Arc::new(AtomicUsize::new(0));
            let mut tables = RelicTables::new(watch(runtime.path()));
            // Nothing stored and no tables from orbiter: a fetch starts.
            let start = tables.start(
                Some(app_data.path()),
                fixed(list("Lex Prime Barrel"), &fetches),
            );
            assert!(start.is_none());
            let fetch = tables.fetch.take().expect("a fetch behind it");
            // orbiter's tables turn up while it runs.
            fs::write(
                runtime.path().join(crate::orbiter_bridge::RELICS_FILE),
                list("Kullervo Prime Blueprint"),
            )
            .unwrap();
            let mut clock = Instant::now();
            assert_eq!(
                names(&next_tables(&mut tables, &mut clock)),
                ["Kullervo Prime Blueprint"]
            );
            // The fetch lands after them.
            let landed = fetch
                .recv_timeout(Duration::from_secs(10))
                .expect("fetched");
            let (sender, receiver) = mpsc::channel();
            sender.send(landed).unwrap();
            tables.fetch = Some(receiver);
            assert!(
                tables.tick(clock).is_none(),
                "the fixed list never replaces orbiter's tables"
            );
            assert!(tables.fetch.is_none());
        }
    }
}
