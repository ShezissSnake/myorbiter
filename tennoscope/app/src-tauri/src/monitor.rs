use super::{
    AccessPolicy, SharedRuntime, apply_outcome, overlay_window, refresh_blocking, reward_capture,
    reward_log::{RewardLogEvent, RewardLogMachine},
    reward_observer::{RewardObservation, RewardObserverState},
    reward_ocr::{self, ScreenRewardSource},
    orbiter_bridge::RelicsWatch,
    reward_recognition::{NOT_SURE, RecognitionTiming, RecognizedRewards, RewardRecognition},
};
use app_core::InventoryRefreshOutcome;
use std::{
    collections::BTreeMap,
    fs,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
        mpsc,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter};
#[cfg(target_os = "linux")]
use warframe_acquisition::LinuxProc as ProcessObserver;
#[cfg(windows)]
use warframe_acquisition::WindowsProc as ProcessObserver;
use warframe_acquisition::{
    AcquisitionError, CatalogCache, CatalogIndex, CatalogLoadSource, GameProcess,
    MarketPriceCache, ProcessDiscovery, RelicCatalogCache, RelicCatalogLoad, RelicCatalogSource,
    RelicRewardIndex, RewardCatalogEntry, WarmOutcome, WfcdCatalogHttp, WfcdRelicCatalogHttp,
};
use warframe_domain::RewardCandidate;

const MARKER: &[u8] = b"Inventory sync done";
const CARRY_LIMIT: usize = 64;

pub struct LogObservation {
    identity: String,
    len: u64,
    bytes: Vec<u8>,
}
impl LogObservation {
    pub fn new(identity: impl Into<String>, len: u64, bytes: Vec<u8>) -> Self {
        Self {
            identity: identity.into(),
            len,
            bytes,
        }
    }
}

pub struct MonitorInput {
    now: u64,
    discovery: Result<Option<u32>, AcquisitionError>,
    launcher_seen: bool,
    log: Result<Option<LogObservation>, AcquisitionError>,
}
impl MonitorInput {
    pub fn running(now: u64, pid: u32, log: Option<LogObservation>) -> Self {
        Self {
            now,
            discovery: Ok(Some(pid)),
            launcher_seen: false,
            log: Ok(log),
        }
    }
    pub fn absent(now: u64, launcher_seen: bool) -> Self {
        Self {
            now,
            discovery: Ok(None),
            launcher_seen,
            log: Ok(None),
        }
    }
    pub fn error(now: u64, error: AcquisitionError) -> Self {
        Self {
            now,
            discovery: Err(error),
            launcher_seen: false,
            log: Ok(None),
        }
    }
    pub fn running_with_log_error(now: u64, pid: u32) -> Self {
        Self {
            now,
            discovery: Ok(Some(pid)),
            launcher_seen: false,
            log: Err(AcquisitionError::MemoryReadFailed { pid }),
        }
    }
}

#[derive(Debug, Eq, PartialEq)]
pub struct MonitorResult {
    pub refresh: bool,
    pub acquisition_health: Option<AcquisitionError>,
    pub log_health: Option<LogMonitorDiagnostic>,
}

pub struct MonitorMachine {
    cooldown: u64,
    process: Option<u32>,
    attached_since: Option<u64>,
    last_refresh: Option<u64>,
    pending: bool,
    log_identity: Option<String>,
    log_offset: u64,
    carry: Vec<u8>,
}

impl MonitorMachine {
    pub fn new(cooldown_seconds: u64) -> Self {
        Self {
            cooldown: cooldown_seconds,
            process: None,
            attached_since: None,
            last_refresh: None,
            pending: false,
            log_identity: None,
            log_offset: 0,
            carry: Vec::new(),
        }
    }

    pub const fn log_offset(&self) -> u64 {
        self.log_offset
    }
    pub const fn process_pid(&self) -> Option<u32> {
        self.process
    }
    pub fn log_identity(&self) -> Option<&str> {
        self.log_identity.as_deref()
    }
    pub fn attached_since(&self) -> Option<u64> {
        self.attached_since
    }

    pub fn tick(&mut self, input: MonitorInput) -> MonitorResult {
        let pid = match input.discovery {
            Ok(Some(pid)) => pid,
            Ok(None) => {
                if self.process.is_some() {
                    log::info!("monitor: game process gone, resetting");
                }
                self.reset_process();
                let acquisition_health = if input.launcher_seen {
                    AcquisitionError::LauncherRunning
                } else {
                    AcquisitionError::GameNotRunning
                };
                return MonitorResult {
                    refresh: false,
                    acquisition_health: Some(acquisition_health),
                    log_health: Some(LogMonitorDiagnostic::Unavailable),
                };
            }
            Err(error) => {
                return MonitorResult {
                    refresh: false,
                    acquisition_health: Some(error),
                    log_health: Some(LogMonitorDiagnostic::Unavailable),
                };
            }
        };
        let mut event = false;
        if self.process != Some(pid) {
            self.reset_process();
            self.process = Some(pid);
            self.attached_since = Some(input.now);
            event = true;
        }
        match input.log {
            Err(error) => {
                log::warn!("monitor: EE.log read failed: {error}");
                MonitorResult {
                    refresh: self.schedule(input.now, event),
                    acquisition_health: None,
                    log_health: Some(LogMonitorDiagnostic::ReadFailed),
                }
            }
            Ok(Some(log)) => {
                event |= self.ingest(log);
                MonitorResult {
                    refresh: self.schedule(input.now, event),
                    acquisition_health: None,
                    log_health: Some(LogMonitorDiagnostic::Ready),
                }
            }
            Ok(None) => MonitorResult {
                refresh: self.schedule(input.now, event),
                acquisition_health: None,
                log_health: Some(LogMonitorDiagnostic::Unavailable),
            },
        }
    }

    fn schedule(&mut self, now: u64, event: bool) -> bool {
        self.pending |= event;
        let ready = self
            .last_refresh
            .is_none_or(|last| now.saturating_sub(last) >= self.cooldown);
        if self.pending && ready {
            self.pending = false;
            self.last_refresh = Some(now);
            true
        } else {
            false
        }
    }

    fn ingest(&mut self, log: LogObservation) -> bool {
        let rotated =
            self.log_identity.as_deref() != Some(&log.identity) || log.len < self.log_offset;
        if rotated {
            log::info!("monitor: EE.log rotated or changed identity");
            self.log_identity = Some(log.identity);
            self.log_offset = 0;
            self.carry.clear();
        }
        if self.log_offset == 0 && log.bytes.is_empty() {
            self.log_offset = log.len;
            return false;
        }
        let mut joined = std::mem::take(&mut self.carry);
        joined.extend_from_slice(&log.bytes);
        let mut triggered = false;
        let mut line_start = 0;
        for (index, byte) in joined.iter().enumerate() {
            if *byte == b'\n' {
                triggered |= joined[line_start..index]
                    .windows(MARKER.len())
                    .any(|window| window == MARKER);
                line_start = index + 1;
            }
        }
        self.carry.extend_from_slice(&joined[line_start..]);
        if self.carry.len() > CARRY_LIMIT {
            self.carry.drain(..self.carry.len() - CARRY_LIMIT);
        }
        self.log_offset = log.len;
        triggered
    }

    fn reset_process(&mut self) {
        self.process = None;
        self.attached_since = None;
        self.log_identity = None;
        self.log_offset = 0;
        self.carry.clear();
        self.pending = false;
    }
}
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum LogMonitorDiagnostic {
    Ready,
    Unavailable,
    ReadFailed,
}

/// Unix seconds of the session a chunk of EE.log belongs to, taken from the `[UTC: ...]` clock the
/// game writes near the top of every log. EE.log lines themselves carry only engine uptime, so
/// this line is the only place a log says when it happened.
pub fn ee_log_session_start_utc(bytes: &[u8]) -> Option<u64> {
    let start = find_subslice(bytes, b"[UTC: ")? + b"[UTC: ".len();
    let end = start + find_subslice(&bytes[start..], b"]")?;
    let clock = std::str::from_utf8(&bytes[start..end]).ok()?;
    civil_from_clock(clock)
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

/// `Sat Aug 22 02:01:50 2026` as seconds since the epoch. The weekday is parsed past rather than
/// checked: the date carries it, and a mismatch is the game's problem to lie about, not ours.
fn civil_from_clock(clock: &str) -> Option<u64> {
    const MONTHS: [&str; 12] = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];
    let mut fields = clock.split_whitespace();
    fields.next()?;
    let month_name = fields.next()?;
    let month = MONTHS.iter().position(|name| *name == month_name)? as u32 + 1;
    let day = fields.next()?.parse::<u32>().ok()?;
    let mut time = fields.next()?.split(':');
    let hour = time.next()?.parse::<u32>().ok()?;
    let minute = time.next()?.parse::<u32>().ok()?;
    let second = time.next()?.parse::<u32>().ok()?;
    let year = fields.next()?.parse::<i64>().ok()?;
    if !(1..=31).contains(&day) || hour > 23 || minute > 59 || second > 59 {
        return None;
    }
    Some(
        (days_from_civil(year, month, day) * 86_400
            + hour as i64 * 3_600
            + minute as i64 * 60
            + second as i64) as u64,
    )
}

/// Days from 1970-01-01, civil algorithm (Hinnant): months are counted from March so a leap day
/// rides at the end of the year instead of splitting February.
fn days_from_civil(year: i64, month: u32, day: u32) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = if year >= 0 { year } else { year - 399 } / 400;
    let year_of_era = year - era * 400;
    let month_from_march = (month as i64 + 9) % 12;
    let day_of_year = (153 * month_from_march + 2) / 5 + day as i64 - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era - 719_468
}

/// Byte offset of the first line at or after `floor` on the log's wall clock, or `None` when every
/// line is older. A line's wall time is the session start plus its leading uptime; a line without
/// one (the game drops it on a few shutdown lines) rides the uptime of the line above.
pub fn ee_log_stale_prefix_end(bytes: &[u8], session_start: u64, floor: u64) -> Option<usize> {
    let floor = floor as f64;
    let session_start = session_start as f64;
    let mut uptime = 0.0_f64;
    let fresh = |line: &[u8], uptime: &mut f64| -> bool {
        if let Some(parsed) = leading_uptime(line) {
            *uptime = parsed;
        }
        session_start + *uptime >= floor
    };
    let mut line_start = 0;
    for (index, byte) in bytes.iter().enumerate() {
        if *byte == b'\n' {
            if fresh(&bytes[line_start..index], &mut uptime) {
                return Some(line_start);
            }
            line_start = index + 1;
        }
    }
    if line_start < bytes.len() && fresh(&bytes[line_start..], &mut uptime) {
        return Some(line_start);
    }
    None
}

/// The engine uptime a line opens with, when it opens with one at all.
fn leading_uptime(line: &[u8]) -> Option<f64> {
    let end = line
        .iter()
        .position(|byte| *byte == b' ' || *byte == b'\t')
        .unwrap_or(line.len());
    let uptime = std::str::from_utf8(&line[..end])
        .ok()?
        .parse::<f64>()
        .ok()?;
    uptime.is_finite().then_some(uptime)
}

/// How far before attachment a line may still have happened and count as fresh. EE.log reaches
/// this process seconds after the events it describes, measured at ~7.5s on 2026-07-27, so a
/// line written just after attach can carry a timestamp from just before it.
pub const EE_LOG_ATTACH_GRACE_SECS: u64 = 60;

/// Where a from-zero read of a replacement EE.log may start, given the moment the monitor attached
/// to the game process it is reading for. `None` means the whole file predates the session and
/// none of it may be replayed.
///
/// 2026-08-22 is why this exists. The EE.log path resolution flipped between Wine prefixes a
/// second after attach, the flip reset the read offset to zero, and the morning's fissure replayed
/// as if it were live: the poller armed from eleven-hour-old relic loads, the reward pipeline ran
/// against a screen that did not exist, and health ended the day degraded for a game that was
/// never running. A file that cannot be placed in time at all is treated as stale: a missed
/// reward is quieter than a false report.
pub fn ee_log_rotation_keep_from(
    bytes: &[u8],
    file_created_unix: Option<u64>,
    attached_since: Option<u64>,
) -> Option<usize> {
    let Some(attached) = attached_since else {
        return Some(0);
    };
    let floor = attached.saturating_sub(EE_LOG_ATTACH_GRACE_SECS);
    if let Some(session_start) = ee_log_session_start_utc(bytes) {
        return ee_log_stale_prefix_end(bytes, session_start, floor);
    }
    if file_created_unix.is_some_and(|created| created >= floor) {
        return Some(0);
    }
    None
}
#[cfg(unix)]
pub(crate) fn inventory_log_path(pid: u32) -> Option<PathBuf> {
    inventory_log_path_at(Path::new("/proc"), pid)
}

/// On Windows the game writes to its own `%LOCALAPPDATA%`, so there is no prefix to discover and
/// the PID is not needed, but the signature is shared with the Wine path, which does need it.
#[cfg(windows)]
pub(crate) fn inventory_log_path(_pid: u32) -> Option<PathBuf> {
    inventory_log_under(Path::new(&std::env::var_os("LOCALAPPDATA")?))
}

/// The log under a given `%LOCALAPPDATA%`, if the game has written one.
///
/// Taking the root as an argument is what makes the layout testable against a synthetic tree; the
/// Wine path is parameterised the same way and for the same reason.
#[cfg(windows)]
pub fn inventory_log_under(local_appdata: &Path) -> Option<PathBuf> {
    let path = local_appdata.join("Warframe/EE.log");
    // `is_file` and not `exists`: an uninstall can leave the folder behind, and taking a directory
    // for the log turns every later read into a permission error instead of "the game has not run".
    path.is_file().then_some(path)
}

#[cfg(unix)]
pub fn inventory_log_path_at(proc_root: &Path, pid: u32) -> Option<PathBuf> {
    let mut prefixes = Vec::new();
    let process_root = proc_root.join(pid.to_string());
    if let Ok(environment) = fs::read(process_root.join("environ"))
        && let Some(prefix) = environment
            .split(|byte| *byte == 0)
            .find_map(|entry| entry.strip_prefix(b"WINEPREFIX="))
            .and_then(|value| String::from_utf8(value.to_vec()).ok())
    {
        prefixes.push(PathBuf::from(prefix));
    }
    for source in [
        fs::read_link(process_root.join("exe"))
            .ok()
            .map(|path| path.to_string_lossy().into_owned()),
        fs::read_to_string(process_root.join("maps")).ok(),
    ]
    .into_iter()
    .flatten()
    {
        for line in source.lines() {
            let Some(path_start) = line.find('/') else {
                continue;
            };
            if let Some((prefix, _)) = line[path_start..].rsplit_once("/drive_c/") {
                prefixes.push(PathBuf::from(prefix));
            }
        }
    }
    prefixes.sort();
    prefixes.dedup();
    for prefix in prefixes {
        let users = prefix.join("drive_c/users");
        let Ok(users) = fs::read_dir(users) else {
            continue;
        };
        for user in users.flatten() {
            for relative in [
                "AppData/Local/Warframe/EE.log",
                "Local Settings/Application Data/Warframe/EE.log",
            ] {
                let path = user.path().join(relative);
                if path.is_file() {
                    return Some(path);
                }
            }
        }
    }
    None
}

#[cfg(target_os = "linux")]
fn should_close_portal(previous: Option<u32>, current: Option<u32>) -> bool {
    previous.is_some() && current.is_none()
}

fn confirmed_process_observation<T: Copy, E>(
    discovered: &Result<Option<T>, E>,
) -> Option<Option<T>> {
    discovered.as_ref().ok().copied()
}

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
                overlay_notice = overlay_window::show_reward_overlay(app, transition.choices.len());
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
            overlay_window::hide_reward_overlay(app);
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
        overlay_window::hide_reward_overlay(app);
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
            reward_session.game_gone(&|| overlay_window::hide_reward_overlay(&app));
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

pub fn spawn_monitor_refresh_task(
    task: impl FnOnce() + Send + 'static,
) -> std::thread::JoinHandle<()> {
    std::thread::spawn(task)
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

/// How long a stored relic list counts as current, as the item catalogue does.
const RELIC_LIST_MAX_AGE_SECS: u64 = super::CATALOG_MAX_AGE_SECS;
/// How often orbiter's relic tables are looked at for a change: a file's length and time.
const RELIC_TABLES_CHECK: Duration = Duration::from_secs(5);

/// Where the reward reader's relic tables come from, and what keeps them current.
///
/// orbiter's tables whenever there are any: they follow the official drop tables, where the list
/// TennoScope fetches is a fixed snapshot, so they win however old their file is, and the fixed
/// list is never fetched or stored while they are there. They are read again whenever orbiter
/// writes new ones. Without them the stored list stands in, but one older than
/// [`RELIC_LIST_MAX_AGE_SECS`] only with a fetch behind it, and orbiter's tables still replace
/// it the moment they turn up.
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

    /// The tables to start from: orbiter's, else the stored list (starting a fetch when it is old
    /// or missing). `source` makes the fetch's client; the fetch runs on its own thread.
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
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        let cached = RelicCatalogCache::new(&directory).load_cached().ok();
        let (index, fetch) = stored_relics(cached, now);
        if fetch {
            self.fetch = Some(spawn_relic_fetch(directory, source));
        }
        index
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

/// The stored relic list to start from, and whether a fetch must follow it: one fetched less than
/// [`RELIC_LIST_MAX_AGE_SECS`] ago stands alone, an older one (or one dated ahead of the clock)
/// only until the fetch replaces it, and none at all waits for the fetch.
fn stored_relics(cached: Option<RelicCatalogLoad>, now: u64) -> (Option<RelicRewardIndex>, bool) {
    match cached {
        Some(load) => {
            let fetched = load.fetched_unix();
            let current = fetched <= now && now - fetched < RELIC_LIST_MAX_AGE_SECS;
            (Some(load.index().clone()), !current)
        }
        None => (None, true),
    }
}

/// Fetch the relic list and store it, off the monitor's thread. Sends the list only when it came
/// from the network: when the fetch fails the stored list is what the reader already has.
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

/// A string that stays the same while the log grows and changes when the log is replaced.
///
/// The monitor resumes at a byte offset, so it has to be able to tell "the same file, longer" from
/// "a new file that happens to be at the same path": getting that wrong either re-reads the whole
/// log or silently skips the start of a new one.
///
/// This was `dev:ino`, which is exactly the right answer and does not exist on Windows. Creation
/// time is the portable stand-in: the game rotates `EE.log` by writing a new file, which gets a new
/// creation time, while appending to the open one does not. Where the platform has no creation time
/// the path alone still distinguishes logs; only rotation-in-place goes unnoticed, and the length
/// check the caller already does catches the truncation that comes with it.
///
/// Seconds, not the full precision the platform offers: under Wine the reported creation time
/// jitters by a few hundred microseconds between reads of the same unmodified file, which would
/// make every poll look like a rotation and re-read the log from zero. A rotation and the append
/// before it cannot share a second and also matter, since the replacement log starts empty, so the
/// length check catches it either way.
pub fn log_identity(path: &Path, metadata: &fs::Metadata) -> String {
    let created = metadata
        .created()
        .ok()
        .and_then(|created| created.duration_since(UNIX_EPOCH).ok())
        .map(|since| since.as_secs());
    match created {
        Some(created) => format!("{}:{created}", path.display()),
        None => path.display().to_string(),
    }
}

/// Whether the log line about the followed EE.log path differs from the last one emitted.
///
/// The resolution debug line exists to explain which game the monitor is following (Wine prefix
/// surprises are the usual cause for confusion), so it must print when that state changes
/// (pid found, pid lost, another pid, another path) and stay silent while the same path is
/// being polled at up to ten times a second.
/// The EE.log path already resolved for this process, while the file is still there. Resolving
/// it reads the game's `environ`, `exe` and whole `maps`, and a running game's log does not move,
/// so the search runs once per process (and again only if the file disappears).
fn known_log_path(tracked: Option<&(u32, Option<PathBuf>)>, pid: u32) -> Option<PathBuf> {
    match tracked {
        Some((tracked_pid, Some(path))) if *tracked_pid == pid && path.is_file() => {
            Some(path.clone())
        }
        _ => None,
    }
}

fn monitor_path_changed(
    tracked: Option<&(u32, Option<PathBuf>)>,
    pid: u32,
    path: Option<&Path>,
) -> bool {
    match (tracked, path) {
        (None, _) => true,
        (Some((tracked_pid, _)), None) => *tracked_pid != pid,
        (Some((tracked_pid, Some(tracked))), Some(path)) => {
            *tracked_pid != pid || tracked.as_path() != path
        }
        (Some(_), Some(_)) => false,
    }
}

/// How much of EE.log to fold when catching up on a fissure already in progress at attach.
/// Enough to carry the mission's relic lines through the game's ordinary chatter (a few hundred
/// KB a minute) without replaying an evening of history into anything.
const TAIL_SCAN: u64 = 1024 * 1024;

/// The last stretch of a file, for one-shot state recovery. Any failure reads as "no tail":
/// the caller simply learns nothing, which is where it started.
fn log_tail(path: &Path, limit: u64) -> Vec<u8> {
    let Ok(metadata) = fs::metadata(path) else {
        return Vec::new();
    };
    let len = metadata.len();
    let start = len.saturating_sub(limit);
    let Ok(mut file) = fs::File::open(path) else {
        return Vec::new();
    };
    if file.seek(SeekFrom::Start(start)).is_err() {
        return Vec::new();
    }
    let mut bytes = Vec::with_capacity((len - start) as usize);
    if file.take(len - start).read_to_end(&mut bytes).is_err() {
        return Vec::new();
    }
    bytes
}

pub fn build_monitor_input(
    machine: &MonitorMachine,
    now: u64,
    pid: u32,
    path: Option<PathBuf>,
) -> (MonitorInput, Vec<u8>) {
    let Some(path) = path else {
        return (MonitorInput::running(now, pid, None), Vec::new());
    };
    let metadata = match fs::metadata(&path) {
        Ok(metadata) => metadata,
        Err(error) => {
            log::warn!("monitor: EE.log open failed: {error}");
            return (MonitorInput::running_with_log_error(now, pid), Vec::new());
        }
    };
    let identity = log_identity(&path, &metadata);
    if machine.process_pid() != Some(pid) {
        return (
            MonitorInput::running(
                now,
                pid,
                Some(LogObservation::new(identity, metadata.len(), Vec::new())),
            ),
            Vec::new(),
        );
    }
    let offset = if machine.log_identity() == Some(identity.as_str())
        && metadata.len() >= machine.log_offset()
    {
        machine.log_offset()
    } else {
        0
    };
    if metadata.len() == offset {
        return (
            MonitorInput::running(
                now,
                pid,
                Some(LogObservation::new(identity, offset, Vec::new())),
            ),
            Vec::new(),
        );
    }
    let mut file = match fs::File::open(path) {
        Ok(file) => file,
        Err(error) => {
            log::warn!("monitor: EE.log open failed: {error}");
            return (MonitorInput::running_with_log_error(now, pid), Vec::new());
        }
    };
    if file.seek(SeekFrom::Start(offset)).is_err() {
        return (MonitorInput::running_with_log_error(now, pid), Vec::new());
    }
    let requested = (metadata.len() - offset).min(1024 * 1024);
    let mut bytes = Vec::with_capacity(requested as usize);
    if file.take(requested).read_to_end(&mut bytes).is_err() {
        return (MonitorInput::running_with_log_error(now, pid), Vec::new());
    }
    // A read from zero means the log changed identity under the same process: a rotation, or the
    // path resolution settling on a different Wine prefix's EE.log. Everything from before this
    // process was attached is not this session's events, and replaying it as if it were is the
    // whole of the 2026-08-22 ghost report: an hours-old fissure armed the poller, ran the
    // reward pipeline against a screen that was not there, and left health degraded for a game
    // that was never running.
    let mut observation_len = offset + bytes.len() as u64;
    if offset == 0 {
        let created_unix = metadata
            .created()
            .ok()
            .and_then(|created| created.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|since| since.as_secs());
        match ee_log_rotation_keep_from(&bytes, created_unix, machine.attached_since()) {
            Some(0) => {}
            Some(keep) => {
                log::warn!(
                    "monitor: EE.log changed identity under the game process; skipping {} bytes \
                     that predate this session",
                    keep
                );
                bytes.drain(..keep);
            }
            None => {
                log::warn!(
                    "monitor: EE.log changed identity to a log from an earlier session; skipping \
                     all {} bytes",
                    bytes.len()
                );
                bytes.clear();
                // Past this read, not just up to it: a stale file larger than the read cap would
                // otherwise hand its remainder over one incremental chunk at a time.
                observation_len = metadata.len();
            }
        }
    }
    let log_bytes = bytes.clone();
    (
        MonitorInput::running(
            now,
            pid,
            Some(LogObservation::new(identity, observation_len, bytes)),
        ),
        log_bytes,
    )
}

/// A generation token captured by every worker and publication owned by one monitor run.
#[derive(Clone, Debug)]
pub struct MonitorGeneration {
    id: u64,
    current: Arc<AtomicU64>,
    stop: Arc<std::sync::atomic::AtomicBool>,
    publication: Arc<Mutex<()>>,
}

impl MonitorGeneration {
    pub fn new(id: u64, current: Arc<AtomicU64>) -> Self {
        current.store(id, Ordering::Release);
        Self {
            id,
            current,
            stop: Arc::new(std::sync::atomic::AtomicBool::new(false)),
            publication: Arc::new(Mutex::new(())),
        }
    }

    pub const fn id(&self) -> u64 {
        self.id
    }

    pub fn request_stop(&self) {
        let _publication = self
            .publication
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        self.stop.store(true, Ordering::Release);
    }

    pub fn is_current(&self) -> bool {
        !self.stop.load(Ordering::Acquire) && self.current.load(Ordering::Acquire) == self.id
    }

    pub fn publish(&self, publication: impl FnOnce()) -> bool {
        let _publication = self
            .publication
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if !self.is_current() {
            return false;
        }
        publication();
        true
    }
}

/// Minimal lifecycle body used by contract tests without constructing a Tauri application.
pub fn spawn_generation_worker(
    generation: MonitorGeneration,
    started: std::sync::mpsc::Sender<u64>,
    retired: std::sync::mpsc::Sender<u64>,
) -> std::thread::JoinHandle<()> {
    std::thread::spawn(move || {
        let _ = started.send(generation.id());
        while generation.is_current() {
            std::thread::park_timeout(Duration::from_millis(10));
        }
        let _ = retired.send(generation.id());
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use local_store::SnapshotMeta;
    use warframe_acquisition::MasteryFacts;
    use warframe_domain::{
        CatalogItem, Category, InventoryEntry, InventorySnapshot, ItemId, MasteryMark,
    };

    #[cfg(target_os = "linux")]
    #[test]
    fn portal_close_is_requested_once_when_the_game_exits() {
        assert!(should_close_portal(Some(42), None));
        assert!(!should_close_portal(None, None));
        assert!(!should_close_portal(None, Some(42)));
        assert!(!should_close_portal(Some(42), Some(42)));
        assert!(!should_close_portal(Some(42), Some(43)));
    }

    #[test]
    fn a_resolved_log_path_is_reused_for_the_same_process_while_it_exists() {
        let directory = tempfile::tempdir().expect("temporary prefix");
        let log = directory.path().join("EE.log");
        std::fs::write(&log, b"").expect("log");
        let tracked = Some((42_u32, Some(log.clone())));
        assert_eq!(known_log_path(tracked.as_ref(), 42), Some(log.clone()));
        assert_eq!(known_log_path(tracked.as_ref(), 43), None, "another process searches");
        assert_eq!(known_log_path(Some(&(42, None)), 42), None, "nothing found yet");
        std::fs::remove_file(&log).expect("remove");
        assert_eq!(known_log_path(tracked.as_ref(), 42), None, "a vanished log searches");
    }

    #[test]
    fn monitor_path_changed_fires_on_the_first_observation() {
        assert!(monitor_path_changed(None, 42, None));
    }

    #[test]
    fn monitor_path_changed_is_silent_while_the_same_path_is_tracked() {
        let path = Path::new("/prefix/drive_c/EE.log");
        let tracked = Some((42, Some(path.to_path_buf())));
        assert!(!monitor_path_changed(tracked.as_ref(), 42, Some(path)));
    }

    #[test]
    fn monitor_path_changed_silent_when_the_log_disappears() {
        let path = Some((42u32, Some(PathBuf::from("/p/EE.log"))));
        assert!(!monitor_path_changed(path.as_ref(), 42, None));
    }

    #[test]
    fn monitor_path_changed_fires_when_the_pid_changes() {
        let tracked = Some((42u32, Some(PathBuf::from("/p/EE.log"))));
        assert!(monitor_path_changed(
            tracked.as_ref(),
            43,
            Some(Path::new("/p/EE.log"))
        ));
    }

    #[test]
    fn monitor_path_changed_fires_when_the_path_moves() {
        let tracked = Some((42u32, Some(PathBuf::from("/p/EE.log"))));
        assert!(monitor_path_changed(
            tracked.as_ref(),
            42,
            Some(Path::new("/q/EE.log"))
        ));
    }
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
        use std::sync::atomic::AtomicUsize;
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
        fn a_stored_list_is_taken_alone_only_while_it_is_current() {
            let load = |fetched| {
                let dir = tempfile::tempdir().expect("dir");
                store(dir.path(), list("Lex Prime Barrel"), fetched);
                RelicCatalogCache::new(dir.path().join("catalog"))
                    .load_cached()
                    .ok()
            };
            let now = now();
            let (held, fetch) = stored_relics(load(now - 60), now);
            assert_eq!(
                held.map(|held| names(&held)),
                Some(vec!["Lex Prime Barrel".to_owned()])
            );
            assert!(!fetch, "a list fetched a minute ago stands alone");
            let (held, fetch) = stored_relics(load(now - RELIC_LIST_MAX_AGE_SECS), now);
            assert!(held.is_some(), "an old list still serves until the fetch lands");
            assert!(fetch, "but only with a fetch behind it");
            let (_, fetch) = stored_relics(load(now + 3600), now);
            assert!(fetch, "a list dated ahead of the clock is no proof of being current");
            assert!(matches!(stored_relics(None, now), (None, true)));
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
        fn an_old_stored_list_serves_until_the_fetch_behind_it_lands() {
            let runtime = tempfile::tempdir().expect("runtime");
            let app_data = tempfile::tempdir().expect("app data");
            store(
                app_data.path(),
                list("Lex Prime Barrel"),
                now() - 2 * RELIC_LIST_MAX_AGE_SECS,
            );
            let fetches = Arc::new(AtomicUsize::new(0));
            let mut tables = RelicTables::new(watch(runtime.path()));
            let index = tables
                .start(
                    Some(app_data.path()),
                    fixed(list("Gyre Prime Blueprint"), &fetches),
                )
                .expect("the old list, for now");
            assert_eq!(names(&index), ["Lex Prime Barrel"]);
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
        fn a_failed_fetch_leaves_the_old_list_serving_and_hands_nothing_over() {
            let runtime = tempfile::tempdir().expect("runtime");
            let app_data = tempfile::tempdir().expect("app data");
            store(
                app_data.path(),
                list("Lex Prime Barrel"),
                now() - 2 * RELIC_LIST_MAX_AGE_SECS,
            );
            let generation = app_data.path().join("catalog/relic-generation.json");
            let stored = fs::read(&generation).expect("stored list");
            let fetches = Arc::new(AtomicUsize::new(0));
            let counted = Arc::clone(&fetches);
            let mut tables = RelicTables::new(watch(runtime.path()));
            let index = tables
                .start(Some(app_data.path()), move || {
                    Ok::<_, ()>(Down(counted))
                })
                .expect("the old list");
            assert_eq!(names(&index), ["Lex Prime Barrel"]);
            let fetch = tables.fetch.take().expect("a fetch behind it");
            assert!(
                fetch.recv_timeout(Duration::from_secs(10)).is_err(),
                "a failed fetch hands nothing over"
            );
            assert_eq!(fetches.load(Ordering::SeqCst), 1);
            assert_eq!(fs::read(&generation).unwrap(), stored, "the stored list as it was");
        }

        #[test]
        fn orbiters_tables_are_read_again_when_they_change() {
            let runtime = tempfile::tempdir().expect("runtime");
            let app_data = tempfile::tempdir().expect("app data");
            store(app_data.path(), list("Lex Prime Barrel"), now());
            let fetches = Arc::new(AtomicUsize::new(0));
            let mut tables = RelicTables::new(watch(runtime.path()));
            // Started before orbiter wrote its tables: the stored list, current, so no fetch.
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
