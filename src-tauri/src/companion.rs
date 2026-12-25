//! Starting TennoScope from MyOrbiter, so only one app needs opening.
//!
//! MyOrbiter reads TennoScope's data, and only TennoScope can read the reward cards off the screen,
//! so both have to run. MyOrbiter starts it with `--background` (a patched TennoScope then shows no
//! window, only its overlay over the game), and stops it when MyOrbiter closes. A TennoScope you
//! started yourself is left alone: MyOrbiter only ever stops the one it started.
//! On Windows it also ends when MyOrbiter's process ends however that happens (a job object, see
//! `win`), and stopping it never starts another program.
//!
//! The release builds carry a patched TennoScope inside them (the AppImage another AppImage, the
//! Windows installer an `.exe` with its Tesseract), so nobody installs it separately. TennoScope
//! doesn't run on macOS: there MyOrbiter does without it.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// The process name TennoScope runs under (`/proc/<pid>/comm` on Linux).
#[cfg(windows)]
const PROCESS: &str = "tennoscope.exe";
#[cfg(not(windows))]
const PROCESS: &str = "tennoscope";

/// A process or program file named as TennoScope: `tennoscope` or `tennoscope.exe`, any case. The
/// same test says which running processes are TennoScope (`running`) and which chosen programs may
/// be started (`program_allowed`), so a program MyOrbiter accepts is also seen running.
fn tennoscope_name(name: &str) -> bool {
    name.eq_ignore_ascii_case("tennoscope") || name.eq_ignore_ascii_case("tennoscope.exe")
}

/// Whether TennoScope runs on this system at all (it doesn't on macOS).
pub const SUPPORTED: bool = cfg!(any(target_os = "linux", windows));

/// Where the TennoScope MyOrbiter carries sits, under MyOrbiter's resource folder.
#[cfg(target_os = "linux")]
pub const BUNDLED: &str = "tennoscope/TennoScope.AppImage";
#[cfg(not(target_os = "linux"))]
pub const BUNDLED: &str = "tennoscope/tennoscope.exe";
/// Remembers the TennoScope MyOrbiter started, across a MyOrbiter restart.
#[cfg_attr(test, allow(dead_code))]
const PID_FILE: &str = "orbiter-tennoscope.pid";

/// A process, told apart from a later one that reuses its pid by when it started.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Proc {
    pid: u32,
    /// When it started: field 22 of `/proc/<pid>/stat` on Linux (clock ticks after boot), seconds
    /// since 1970 elsewhere.
    start: u64,
}

#[derive(Default)]
pub struct Companion {
    /// Where the TennoScope inside this build of MyOrbiter is expected, even while the file isn't
    /// there (an antivirus may have removed it): `find_binary` looks at the file each time, so a
    /// copy restored later is found without restarting MyOrbiter.
    bundled: Mutex<Option<PathBuf>>,
    /// The last look found the expected copy missing (see `bundled_gone`), so the log says it once.
    bundled_gone_logged: AtomicBool,
    /// This build was installed with a TennoScope inside it (`carries_copy`), so a copy is expected
    /// even when its whole folder is gone or MyOrbiter couldn't tell its own folder.
    bundled_expected: AtomicBool,
    /// The program you chose in Settings, if any, and the file that keeps it (see `set_custom`).
    /// It lives here, not in the page's settings: the page can ask to change it, but can't make
    /// MyOrbiter start a program by naming it in a request.
    custom: Mutex<Option<String>>,
    custom_file: Mutex<Option<PathBuf>>,
    /// The TennoScope MyOrbiter started, if it's the one running. Shared with the threads that
    /// watch a hand-off (see `ask`).
    started: Arc<Mutex<Option<Proc>>>,
    /// What TennoScope last answered, so the log has a line per change (`Seen`).
    seen: Mutex<Seen>,
    /// Held while starting one: two checks at once (the page polls) must not start two.
    starting: Mutex<()>,
    /// How often the TennoScope MyOrbiter started has ended by itself lately, and so whether
    /// MyOrbiter starts it again (see `Relaunch`). Shared with the thread that waits for it.
    relaunch: Arc<Mutex<Relaunch>>,
    /// Whether the TennoScope in `started` is the copy inside MyOrbiter (as it was started, not the
    /// program found now). Shared with the thread that watches a hand-off.
    started_bundled: Arc<AtomicBool>,
    /// `stop` is under way (set as it begins, cleared as it returns, whatever the outcome): a
    /// request isn't passed on then, and a hand-off isn't kept (see `ask`).
    stopping: Arc<AtomicBool>,
    /// A TennoScope that was still running `STOP_WAIT` after being asked to stop: a later `stop`
    /// asks again but doesn't wait for it again.
    wont_stop: Mutex<Option<Proc>>,
    /// Why the program chosen in Settings was dropped as MyOrbiter opened (`load_custom`), until a
    /// program is chosen or forgotten.
    custom_dropped: Mutex<Option<String>>,
}

/// A run that lasts this long is a TennoScope that worked: one that ends after it is one more
/// crash to start over from, not one more in a row.
const STEADY: Duration = Duration::from_secs(120);
/// The wait before the first restart; each one after it waits twice as long.
const RETRY_FIRST: Duration = Duration::from_secs(15);
/// After this many starts in a row that each failed or ended within `STEADY`, MyOrbiter stops
/// starting it by itself until the player starts it (Start TennoScope, in the TennoScope panel).
const MAX_TRIES: u32 = 4;

/// What MyOrbiter does about a TennoScope that ends by itself (a crash, a kill by the system, a
/// start that fails), so that nothing restarts in a loop: a growing wait between starts, and no more
/// after `MAX_TRIES` in a row. MyOrbiter stopping it (`stop`) is not an end.
#[derive(Debug)]
struct Relaunch {
    /// The wait before the first restart (`RETRY_FIRST`; shorter in tests).
    first: Duration,
    /// The run MyOrbiter is keeping track of: its pid and when it began.
    current: Option<(u32, Instant)>,
    /// Starts in a row that each failed or ended within `STEADY`.
    tries: u32,
    wait_until: Option<Instant>,
    gave_up: bool,
    /// Why the last start failed, while that is the latest end (a run since clears it): the page
    /// keeps it in its words once MyOrbiter gives up, as TennoScope's own log has nothing then.
    start_error: Option<String>,
}

impl Default for Relaunch {
    fn default() -> Self {
        Self { first: RETRY_FIRST, current: None, tries: 0, wait_until: None, gave_up: false, start_error: None }
    }
}

/// What follows a run that ended.
#[derive(Debug, PartialEq)]
enum Next {
    /// Another start, once this long has passed.
    After(Duration),
    GiveUp,
}

/// Why a routine start is held back.
#[derive(Debug, PartialEq)]
enum Held {
    Waiting(Duration),
    GaveUp,
}

impl Relaunch {
    /// A TennoScope MyOrbiter is responsible for began (started, adopted, or a hand-off that turned
    /// into TennoScope).
    fn running(&mut self, pid: u32, now: Instant) {
        self.current = Some((pid, now));
        self.start_error = None;
    }

    /// MyOrbiter stopped it on purpose: its end is not one to count.
    fn stopped(&mut self) {
        self.current = None;
    }

    /// Whether a start by the page's routine check may go ahead now.
    fn may_start(&self, now: Instant) -> Result<(), Held> {
        if self.gave_up {
            return Err(Held::GaveUp);
        }
        match self.wait_until {
            Some(t) if now < t => Err(Held::Waiting(t - now)),
            _ => Ok(()),
        }
    }

    /// The player asked for it (Start TennoScope): the count starts over.
    fn reset(&mut self) {
        *self = Self { first: self.first, current: self.current, ..Self::default() };
    }

    /// Run `pid` ended. None when it isn't the run being tracked (MyOrbiter stopped it, or another
    /// path already noted its end): the first path to see an end counts it, once.
    fn exited(&mut self, pid: u32, now: Instant) -> Option<(Duration, u32, Next)> {
        let (current, began) = self.current?;
        if current != pid {
            return None;
        }
        self.current = None;
        let ran = now.saturating_duration_since(began);
        let (tries, next) = self.ended(ran, now);
        Some((ran, tries, next))
    }

    /// A start that didn't get as far as running (the program couldn't be started), and why.
    fn failed(&mut self, why: String, now: Instant) -> (u32, Next) {
        self.start_error = Some(why);
        self.ended(Duration::ZERO, now)
    }

    /// Counts an end. A run that lasted `STEADY` isn't one of the quick ends in a row: the count
    /// starts over at none, and the restart waits the first wait.
    fn ended(&mut self, ran: Duration, now: Instant) -> (u32, Next) {
        // Given up stays given up until the player starts it (a hand-off that became TennoScope can end after).
        if self.gave_up {
            return (self.tries, Next::GiveUp);
        }
        if ran >= STEADY {
            self.tries = 0;
            self.wait_until = Some(now + self.first);
            return (0, Next::After(self.first));
        }
        self.tries += 1;
        if self.tries >= MAX_TRIES {
            self.gave_up = true;
            self.wait_until = None;
            return (self.tries, Next::GiveUp);
        }
        let wait = self.first * 2u32.pow(self.tries - 1);
        self.wait_until = Some(now + wait);
        (self.tries, Next::After(wait))
    }

    fn view(&self, now: Instant) -> Restart {
        Restart {
            tries: self.tries,
            gave_up: self.gave_up,
            retry_in_ms: self.wait_until.filter(|_| !self.gave_up).map(|t| t.saturating_duration_since(now).as_millis() as u64).filter(|ms| *ms > 0),
            start_error: self.start_error.clone(),
        }
    }
}

/// Says in the log what happened to a run that ended and what MyOrbiter does next.
fn log_end(what: &str, tries: u32, next: &Next) {
    match next {
        Next::After(wait) if tries == 0 => log::warn!(target: "myorbiter::tennoscope", "{what}; starting it again in {} s", wait.as_secs()),
        Next::After(wait) => log::warn!(target: "myorbiter::tennoscope", "{what}; starting it again in {} s (try {tries} of {MAX_TRIES})", wait.as_secs()),
        Next::GiveUp => log::error!(target: "myorbiter::tennoscope", "{what}; it has now failed to start or ended within {} s of starting {MAX_TRIES} times in a row, so MyOrbiter stops starting it by itself (Start TennoScope, in the TennoScope panel, tries again)", STEADY.as_secs()),
    }
}

/// How a process ended, in words for the log. Which signal matters: 9 is the system ending it (out
/// of memory, or a kill), 11 a crash in the program itself.
fn describe_exit(code: Option<i32>, signal: Option<i32>) -> String {
    match (code, signal) {
        (_, Some(sig)) => {
            let name = match sig {
                1 => "SIGHUP",
                4 => "SIGILL",
                6 => "SIGABRT",
                7 => "SIGBUS",
                9 => "SIGKILL",
                11 => "SIGSEGV",
                15 => "SIGTERM",
                _ => "a signal",
            };
            format!("was ended by signal {sig} ({name})")
        }
        (Some(code), None) => format!("exited with code {code}"),
        (None, None) => "ended".to_owned(),
    }
}

#[cfg(unix)]
fn signal_of(status: &std::process::ExitStatus) -> Option<i32> {
    use std::os::unix::process::ExitStatusExt;
    status.signal()
}
#[cfg(not(unix))]
fn signal_of(_: &std::process::ExitStatus) -> Option<i32> {
    None
}

/// What the player is told when no TennoScope is found and none is expected inside this build.
const NOT_FOUND: &str = "TennoScope wasn't found. Choose it in Settings, TennoScope, Program.";

/// What the player is told when the TennoScope inside MyOrbiter is gone from where it was installed.
/// On Windows it names where Windows Security keeps what it removed (as docs/install.md does).
pub fn missing_message(path: &Path) -> String {
    if cfg!(windows) {
        format!(
            "The TennoScope inside MyOrbiter is missing: {}. An antivirus may have removed it. Restore it from the antivirus's quarantine (in Windows Security: Virus & threat protection, then Protection history), or allow it there and reinstall MyOrbiter by running its installer again.",
            path.display()
        )
    } else {
        format!(
            "The TennoScope inside MyOrbiter is missing: {}. An antivirus may have removed it. Restore it from the antivirus's quarantine or allow it, or reinstall MyOrbiter.",
            path.display()
        )
    }
}

/// What the player is told when a build installed with a TennoScope has none at all: the copy's
/// whole folder is gone (`path`, where it was looked for), or MyOrbiter couldn't tell its own folder
/// (none). The Settings way stays beside it: a build bundled without its copy (a local
/// `npm run tauri build`) can't be told from an install (`carries_copy`).
pub fn lost_message(path: Option<&Path>) -> String {
    let lead = match path {
        Some(p) => format!("The TennoScope that comes with MyOrbiter isn't where it was installed: {}.", p.display()),
        None => "MyOrbiter can't find the TennoScope that comes with it.".to_string(),
    };
    let tail = if cfg!(windows) {
        "Run MyOrbiter's installer again to put it back, or choose its program in Settings, TennoScope. If Windows Security removed it, allow it there first (Virus & threat protection, then Protection history)."
    } else {
        "Reinstall MyOrbiter to put it back, or choose its program in Settings, TennoScope."
    };
    format!("{lead} {tail}")
}

/// Whether a build carries a TennoScope inside it: a release build installed by its installer, as
/// an AppImage or as a package (`bundled`: the bundle it was made as is known), on a system
/// TennoScope runs on. A development build or one run straight from its folder doesn't. The
/// release builds are bundled with src-tauri/tauri.bundle.json, which puts the copy in; the
/// config embedded in the build doesn't keep the bundle's resources, so a build bundled without
/// that file can't be told apart here.
pub fn carries_copy(debug: bool, os: &str, bundled: bool) -> bool {
    !debug && bundled && matches!(os, "linux" | "windows")
}

/// What the player is told when the program chosen in Settings can't be started any more (`why`,
/// from `check_custom`: most likely it was removed or moved while MyOrbiter ran).
fn chosen_gone_message(why: &str) -> String {
    format!("The TennoScope chosen in Settings can't be started: {why}. Choose it again in Settings, TennoScope, Program, or press Find it there to use the one MyOrbiter finds.")
}

/// What a request to a running TennoScope gets when MyOrbiter has no program to pass it on with (a
/// request is passed on by starting the program again): say a TennoScope the player started runs
/// while the copy inside MyOrbiter is missing (`missing`).
fn ask_without_program(missing: Option<&Path>) -> String {
    let gone = missing.map(|p| format!(" (the one inside MyOrbiter is missing: {})", p.display())).unwrap_or_default();
    format!("TennoScope is running, but MyOrbiter passes requests to it by starting its program, and has none to start{gone}. Choose the TennoScope you run in Settings, TennoScope, Program.")
}

/// Whether a hand-off process still up after `HAND_OFF` is TennoScope now (the one it was meant for
/// closed, so it carries on as TennoScope itself): only when no other TennoScope runs. Beside
/// another one (the player's own) it is still handing its request over, however slowly.
fn kept_after_hand_off(child: u32, live: &[u32]) -> bool {
    live.iter().all(|&p| p == child)
}

/// The expected copy inside MyOrbiter when it is gone: the file isn't there but its folder is (the
/// notices and the OCR data written beside it stay when an antivirus takes only the program). A
/// build that carries no copy has no such folder, so it isn't reported as missing.
fn bundled_gone_at(expected: Option<&Path>) -> Option<&Path> {
    let expected = expected?;
    (!expected.is_file() && expected.parent().is_some_and(Path::is_dir)).then_some(expected)
}

/// How long `stop` waits for TennoScope to be gone after asking it to stop.
const STOP_WAIT: std::time::Duration = std::time::Duration::from_secs(3);

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

#[derive(Debug, Serialize)]
pub struct Status {
    /// The program MyOrbiter would start, if found.
    pub binary: Option<String>,
    /// The program chosen in Settings, if one is (empty: MyOrbiter finds it).
    pub custom: Option<String>,
    /// That program is the one inside MyOrbiter.
    pub bundled: bool,
    /// Where the TennoScope inside MyOrbiter is expected (none when MyOrbiter couldn't tell its own
    /// folder), whether or not the file is there.
    pub bundled_path: Option<String>,
    /// Nothing was found, no program is chosen in Settings, and the copy inside MyOrbiter is gone
    /// from a folder that is still there: most likely removed after the install.
    pub bundled_missing: bool,
    /// This build was installed with a TennoScope inside it (`carries_copy`): with none found and no
    /// program chosen, the page says to install MyOrbiter again rather than to choose one.
    pub bundled_expected: bool,
    /// TennoScope runs on this system (not on macOS).
    pub supported: bool,
    pub running: bool,
    pub started_by_myorbiter: bool,
    /// The TennoScope MyOrbiter started is the copy inside it (as it was started).
    pub started_bundled: bool,
    /// The program chosen in Settings was dropped as MyOrbiter opened, and why (the player's words).
    pub custom_dropped: Option<String>,
    /// What a patched TennoScope last reported (health, account, access setup), while fresh.
    pub report: Option<serde_json::Value>,
    /// Why there is no report, when there isn't one (`NoReport::code`), so the page can say it.
    pub no_report: Option<&'static str>,
    /// Whether MyOrbiter is holding off starting it again, or has stopped trying.
    pub restart: Restart,
}

/// See `Relaunch`.
#[derive(Debug, Serialize, Default)]
pub struct Restart {
    /// Starts in a row that each failed or ended within two minutes.
    pub tries: u32,
    /// Too many of those: MyOrbiter starts it again only when the player does.
    pub gave_up: bool,
    /// The wait before the next start, when there is one.
    pub retry_in_ms: Option<u64>,
    /// Why the last start failed (the system's words), while that is the latest end.
    pub start_error: Option<String>,
}

/// A patched TennoScope writes its state here every few seconds.
const STATUS_FILE: &str = "tennoscope-status.json";
/// Older than this, the report is from a TennoScope that has stopped.
const REPORT_FRESH_MS: u64 = 15_000;

fn read_report(live: &[u32]) -> Result<serde_json::Value, NoReport> {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
    report_in(&crate::bridge::runtime_dir().ok_or(NoReport::NoFolder)?, live, now)
}

/// The report, if it's recent and from a TennoScope that is still running.
#[cfg(test)]
fn read_report_in(dir: &Path, live: &[u32], now: u64) -> Option<serde_json::Value> {
    report_in(dir, live, now).ok()
}

/// Why there is no report to go by, for MyOrbiter's log.
#[derive(Debug, Clone, PartialEq)]
enum NoReport {
    /// No private folder to share files in (`bridge::runtime_dir`).
    NoFolder,
    NoFile,
    Unreadable,
    /// Older than `REPORT_FRESH_MS`: written by a TennoScope that stopped writing.
    Stale(u64),
    /// Dated this many seconds ahead of the clock: written before the clock was set back, so not
    /// fresh, however long ago that was.
    Ahead(u64),
    /// Written by a TennoScope that isn't running any more (an old file).
    Gone,
}

impl NoReport {
    /// Its kind by a fixed name, for the page (`core/readerFault.ts` words it).
    fn code(&self) -> &'static str {
        match self {
            NoReport::NoFolder => "no_folder",
            NoReport::NoFile => "no_file",
            NoReport::Unreadable => "unreadable",
            NoReport::Stale(_) => "stale",
            NoReport::Ahead(_) => "ahead",
            NoReport::Gone => "gone",
        }
    }

    fn words(&self) -> String {
        match self {
            NoReport::NoFolder => "there's no private folder to share it in".into(),
            NoReport::NoFile => "it hasn't written one".into(),
            NoReport::Unreadable => "its report can't be read".into(),
            NoReport::Stale(secs) => format!("its last report is {secs} s old"),
            NoReport::Ahead(secs) => format!("its last report is dated {secs} s ahead of the clock (the clock was set back since)"),
            NoReport::Gone => "the report there is from a TennoScope that has ended".into(),
        }
    }
}

fn report_in(dir: &Path, live: &[u32], now: u64) -> Result<serde_json::Value, NoReport> {
    let text = fs::read_to_string(dir.join(STATUS_FILE)).map_err(|_| NoReport::NoFile)?;
    let report: serde_json::Value = serde_json::from_str(&text).map_err(|_| NoReport::Unreadable)?;
    let at = report.get("at").and_then(|a| a.as_u64()).ok_or(NoReport::Unreadable)?;
    let pid = report.get("pid").and_then(|p| p.as_u64()).map(|p| p as u32);
    if !pid.map_or(true, |p| live.contains(&p)) {
        return Err(NoReport::Gone);
    }
    // An age below zero is not fresh (as the relic and recipe caches count it).
    let age = now.checked_sub(at).ok_or_else(|| NoReport::Ahead((at - now).div_ceil(1000)))?;
    if age >= REPORT_FRESH_MS {
        return Err(NoReport::Stale(age / 1000));
    }
    Ok(report)
}

/// What TennoScope last answered, as far as MyOrbiter's log tells it: each change is one line
/// (`Seen::changes`), never a name or a path of the player's.
#[derive(Debug, Clone, Default, PartialEq)]
struct Seen {
    running: bool,
    report: Option<Result<(), NoReport>>,
    access: Option<String>,
    game: Option<bool>,
    /// The game reader's state and message ("ready", "Inventory synchronized from warframe-memory").
    reader: Option<(String, String)>,
    catalog: Option<(String, String)>,
    /// When the last request it turned down was, and why.
    refused: Option<(u64, String)>,
}

impl Seen {
    fn of(running: bool, report: &Result<serde_json::Value, NoReport>) -> Seen {
        // Any process of the player's can write the file: each text is one line of at most 200
        // characters, control characters made spaces, so none can start a log line of its own.
        let text = |v: &serde_json::Value| -> String { v.as_str().unwrap_or("").chars().take(200).map(|c| if c.is_control() { ' ' } else { c }).collect() };
        let state = |r: &serde_json::Value, part: &str| {
            let h = &r["health"][part];
            h["state"].is_string().then(|| (text(&h["state"]), text(&h["message"])))
        };
        match report {
            Ok(r) => Seen {
                running,
                report: Some(Ok(())),
                access: r["setup"]["access_mode"].is_string().then(|| text(&r["setup"]["access_mode"])),
                game: r["game_running"].as_bool(),
                reader: state(r, "game_reader"),
                catalog: state(r, "catalog"),
                refused: r["last_error"]["at"].as_u64().map(|at| (at, text(&r["last_error"]["message"]))),
            },
            Err(why) => Seen { running, report: running.then(|| Err(why.clone())), ..Seen::default() },
        }
    }

    /// The lines for what changed from `before` to `self`.
    fn changes(&self, before: &Seen) -> Vec<String> {
        let mut out = Vec::new();
        if self.running != before.running {
            out.push(if self.running { "TennoScope is running".to_string() } else { "TennoScope isn't running".to_string() });
        }
        // By kind: a stale report's age grows every look, and is one change, not one a look.
        fn kind(r: &Option<Result<(), NoReport>>) -> Option<Result<(), std::mem::Discriminant<NoReport>>> {
            r.as_ref().map(|r| r.as_ref().map_err(std::mem::discriminant).copied())
        }
        if kind(&self.report) != kind(&before.report) {
            match (&self.report, &before.report) {
                (Some(Ok(())), Some(Ok(()))) => {}
                (Some(Ok(())), _) => out.push("TennoScope's report received".into()),
                (Some(Err(why)), _) => out.push(format!("no report from TennoScope: {}", why.words())),
                (None, _) => {}
            }
        }
        if self.report != Some(Ok(())) {
            return out;
        }
        if self.access != before.access {
            out.push(format!("TennoScope's access mode: {}", self.access.as_deref().unwrap_or("not chosen")));
        }
        if self.game != before.game {
            out.push(match self.game {
                Some(true) => "TennoScope sees Warframe running".to_string(),
                Some(false) => "TennoScope doesn't see Warframe running".to_string(),
                None => "TennoScope doesn't say whether Warframe runs".to_string(),
            });
        }
        if self.reader != before.reader {
            if let Some((state, message)) = &self.reader {
                out.push(format!("TennoScope's game reader: {state}{}", if message.is_empty() { String::new() } else { format!(" ({message})") }));
            }
        }
        if self.catalog != before.catalog {
            if let Some((state, message)) = self.catalog.as_ref().filter(|(s, _)| s != "ready") {
                out.push(format!("TennoScope's item data: {state}{}", if message.is_empty() { String::new() } else { format!(" ({message})") }));
            }
        }
        if self.refused != before.refused {
            if let Some((_, message)) = &self.refused {
                out.push(format!("TennoScope turned a request down: {message}"));
            }
        }
        out
    }
}

/// The requests MyOrbiter sends a patched TennoScope (see its `orbiter_bridge::asks`). Your
/// warframe.market status isn't one: MyOrbiter holds that itself (see presence.rs). `--access=…`
/// is the Full mode switch (Settings, setup), which shows its warning beside it.
pub fn allowed_ask(arg: &str) -> bool {
    matches!(arg, "--sync" | "--authorize-capture" | "--access=full" | "--access=overlay")
}

/// A program MyOrbiter may start as TennoScope, by its file name: `tennoscope` (`tennoscope.exe` on
/// Windows), or a TennoScope AppImage (`TennoScope*.AppImage`, any case). MyOrbiter starts nothing
/// else, whatever path it is given.
pub fn program_allowed(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|n| n.to_str()) else { return false };
    let lower = name.to_ascii_lowercase();
    tennoscope_name(name) || (lower.starts_with("tennoscope") && lower.ends_with(".appimage"))
}

/// The path from Settings as MyOrbiter will use it, if it may: `~/` expanded, absolute, an existing
/// file, with a TennoScope name (see `program_allowed`).
pub fn check_custom(path: &str) -> Result<PathBuf, String> {
    let p = expand_home(path.trim());
    if !p.is_absolute() {
        return Err(format!("{}: give the program's full path", p.display()));
    }
    if !crate::local_path(&p) {
        return Err(format!("{}: MyOrbiter only starts a TennoScope on this computer, not one on a network share", p.display()));
    }
    if !program_allowed(&p) {
        return Err(format!("{}: MyOrbiter only starts a program named tennoscope, tennoscope.exe or TennoScope….AppImage", p.display()));
    }
    if !p.is_file() {
        return Err(format!("{}: there's no such file", p.display()));
    }
    Ok(p)
}

/// Where to find TennoScope: the path from Settings, then the one inside MyOrbiter, then (in a
/// development build) one built in this checkout's `tennoscope/` folder, then whatever
/// `tennoscope` is in the folders of `path` (`PATH`; none for a build that carries its own,
/// `own_copy_only`).
pub fn find_binary(custom: Option<&str>, bundled: Option<&Path>, path: Option<&std::ffi::OsStr>) -> Option<PathBuf> {
    if let Some(c) = custom.map(str::trim).filter(|c| !c.is_empty()) {
        return check_custom(c).ok();
    }
    let mut candidates: Vec<PathBuf> = bundled.map(Path::to_path_buf).into_iter().collect();
    candidates.extend(checkout_build());
    candidates.extend(path.map(on_path).unwrap_or_default());
    candidates.into_iter().find(|p| p.is_file())
}

/// Whether this build starts no TennoScope but its own (or one chosen in Settings), so that with
/// its copy gone the routine check doesn't start whatever else has the name on PATH: the copy's
/// folder is there, or the build is a published one that carries a copy (`expected`, from
/// `carries_copy`). A build made on this computer (its version is the crate's) may be bundled
/// without a copy, which `carries_copy` can't tell: it goes by the folder alone.
fn own_copy_only(expected: bool, version: &str, bundled: Option<&Path>) -> bool {
    bundled.and_then(Path::parent).is_some_and(Path::is_dir) || (expected && version != env!("CARGO_PKG_VERSION"))
}

/// Where TennoScope would be in each folder of `path` (a `PATH` value). Absolute folders only: an
/// empty entry (`/usr/bin:`) or a relative one (`.`, `bin`) is resolved against the current folder,
/// which may be one someone else can write, and the routine check would start what's there.
fn on_path(path: &std::ffi::OsStr) -> Vec<PathBuf> {
    std::env::split_paths(path).filter(|d| d.is_absolute()).map(|d| d.join(PROCESS)).collect()
}

/// TennoScope as built in the MyOrbiter checkout this development build came from
/// (`tennoscope/target/release/tennoscope`, tennoscope/ORBITER.md). Release builds don't look
/// there: the build machine's folder means nothing on the player's.
#[cfg(debug_assertions)]
fn checkout_build() -> Option<PathBuf> {
    let checkout = Path::new(env!("CARGO_MANIFEST_DIR")).parent()?;
    Some(checkout.join("tennoscope/target/release").join(PROCESS))
}
#[cfg(not(debug_assertions))]
fn checkout_build() -> Option<PathBuf> {
    None
}

fn expand_home(p: &str) -> PathBuf {
    match (p.strip_prefix("~/"), std::env::var_os("HOME")) {
        (Some(rest), Some(home)) => PathBuf::from(home).join(rest),
        _ => PathBuf::from(p),
    }
}

/// Process ids of every running TennoScope.
#[cfg(target_os = "linux")]
pub fn running_in(proc_root: &Path) -> Vec<u32> {
    let Ok(entries) = fs::read_dir(proc_root) else { return Vec::new() };
    entries
        .flatten()
        .filter_map(|e| e.file_name().to_str()?.parse::<u32>().ok())
        .filter(|pid| {
            let dir = proc_root.join(pid.to_string());
            fs::read_to_string(dir.join("comm")).is_ok_and(|c| tennoscope_name(c.trim())) && !exited(&dir)
        })
        .collect()
}

/// The fields of `/proc/<pid>/stat` after the name, which is in parentheses and may hold spaces.
#[cfg(target_os = "linux")]
fn stat_fields(dir: &Path) -> Option<Vec<String>> {
    let stat = fs::read_to_string(dir.join("stat")).ok()?;
    let (_, rest) = stat.rsplit_once(')')?;
    Some(rest.split_whitespace().map(str::to_owned).collect())
}

/// A process that has exited but not been collected yet (state `Z`).
#[cfg(target_os = "linux")]
fn exited(dir: &Path) -> bool {
    stat_fields(dir).is_some_and(|f| f.first().is_some_and(|s| s == "Z"))
}

/// When the process started; the fields after the name begin at field 3, so 22 is index 19.
#[cfg(target_os = "linux")]
fn start_time_in(proc_root: &Path, pid: u32) -> Option<u64> {
    stat_fields(&proc_root.join(pid.to_string()))?.get(19)?.parse().ok()
}

#[cfg(all(target_os = "linux", not(test)))]
fn running() -> Vec<u32> {
    running_in(Path::new("/proc"))
}
/// The tests' view of the system: no TennoScope running (the one on the computer the tests run on
/// is never looked at), so they can start a stand-in.
#[cfg(test)]
fn running() -> Vec<u32> {
    Vec::new()
}

/// A running process's identity; None once it has exited (a zombie included).
#[cfg(target_os = "linux")]
fn proc_of(pid: u32) -> Option<Proc> {
    let root = Path::new("/proc");
    if exited(&root.join(pid.to_string())) {
        return None;
    }
    Some(Proc { pid, start: start_time_in(root, pid)? })
}

/// Elsewhere the process table comes from the system through `sysinfo`. None when the system
/// won't give one (`System::new` can fail), which reads as "no such process" to every caller.
#[cfg(not(target_os = "linux"))]
fn processes() -> Option<sysinfo::System> {
    use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System};
    let mut sys = System::new().ok()?;
    sys.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
    Some(sys)
}

#[cfg(all(not(target_os = "linux"), not(test)))]
fn running() -> Vec<u32> {
    let Some(sys) = processes() else { return Vec::new() };
    sys.processes()
        .values()
        .filter(|p| p.name().to_str().is_some_and(tennoscope_name))
        .map(|p| p.pid().as_u32())
        .collect()
}

#[cfg(not(target_os = "linux"))]
fn proc_of(pid: u32) -> Option<Proc> {
    let sys = processes()?;
    let p = sys.process(sysinfo::Pid::from_u32(pid))?;
    if matches!(p.status(), sysinfo::ProcessStatus::Zombie | sysinfo::ProcessStatus::Dead) {
        return None;
    }
    Some(Proc { pid, start: p.start_time() })
}

/// Still the same process MyOrbiter started: its pid is running and it started when we noted. Not
/// by name: an AppImage takes a moment to become `tennoscope` (its runtime mounts it, then runs
/// its launcher, which runs the program in its place), and the start time already tells a reused
/// pid apart.
fn alive(p: Proc) -> bool {
    proc_of(p.pid) == Some(p)
}

#[cfg(not(test))]
fn pid_file() -> Option<PathBuf> {
    Some(crate::bridge::runtime_dir()?.join(PID_FILE))
}
/// Tests never touch the pid file of a MyOrbiter that is running on the same computer.
#[cfg(test)]
fn pid_file() -> Option<PathBuf> {
    None
}

/// Notes the TennoScope MyOrbiter keeps in the pid file (`bundled`: the copy inside MyOrbiter), or
/// removes the file.
fn remember(p: Option<Proc>, bundled: bool) {
    let Some(file) = pid_file() else { return };
    match p {
        Some(p) => {
            let _ = crate::write_atomic(&file, format!("{} {} {}", p.pid, p.start, u8::from(bundled)).as_bytes(), true);
        }
        None => {
            let _ = fs::remove_file(file);
        }
    }
}

fn parse_pid_file(text: &str) -> Option<Proc> {
    let mut it = text.split_whitespace();
    Some(Proc { pid: it.next()?.parse().ok()?, start: it.next()?.parse().ok()? })
}

/// The pid file's third field: the TennoScope noted is the copy inside MyOrbiter (absent from an
/// older MyOrbiter's file: not known, so not said).
fn pid_file_bundled(text: &str) -> bool {
    text.split_whitespace().nth(2) == Some("1")
}

/// A process's name: `/proc/<pid>/comm` on Linux, the system's process table elsewhere.
#[cfg(target_os = "linux")]
fn name_of(pid: u32) -> Option<String> {
    fs::read_to_string(format!("/proc/{pid}/comm")).ok().map(|n| n.trim().to_owned())
}
#[cfg(not(target_os = "linux"))]
fn name_of(pid: u32) -> Option<String> {
    let sys = processes()?;
    sys.process(sysinfo::Pid::from_u32(pid))?.name().to_str().map(str::to_owned)
}

/// A TennoScope noted in the pid file may be taken over: the same process (pid and start time) and
/// running under TennoScope's name, so a pid file that outlived a restart of the computer (a
/// runtime folder under a temp folder that isn't cleared) never names some other process. An
/// earlier MyOrbiter's TennoScope is long past its AppImage's launcher by now.
fn adoptable(noted: Proc) -> bool {
    alive(noted) && name_of(noted.pid).is_some_and(|n| tennoscope_name(&n))
}

#[cfg(unix)]
fn terminate(pid: u32) {
    // SAFETY: kill has no memory preconditions; the pid was just checked to be our TennoScope.
    unsafe {
        libc::kill(pid as libc::pid_t, libc::SIGTERM);
    }
}
/// On Windows through a handle to the process, never by starting another program: `sysinfo`'s
/// `kill` runs `taskkill.exe`, and `stop` also runs from `RunEvent::Exit`, which Windows reaches
/// inside WM_ENDSESSION while it ends the session. A program started then can't initialise and
/// Windows shows "taskkill.exe - Application Error (0xc0000142)" at every shutdown.
#[cfg(windows)]
fn terminate(pid: u32) {
    win::terminate(pid);
}
#[cfg(not(any(unix, windows)))]
fn terminate(_pid: u32) {}

/// Stopping TennoScope on Windows without starting a program: a handle to the process for `stop`,
/// and a job object that ends the TennoScope MyOrbiter started when MyOrbiter's process ends,
/// however it ends (a crash, Task Manager, the session ending before `stop` runs). Six kernel32
/// functions, declared here; every Windows program links kernel32.
#[cfg(windows)]
mod win {
    use std::ffi::c_void;
    use std::os::windows::io::AsRawHandle;
    use std::sync::OnceLock;

    type Handle = *mut c_void;

    const PROCESS_TERMINATE: u32 = 0x0001;
    /// `JobObjectExtendedLimitInformation`, the class `ExtendedLimits` is set with.
    const EXTENDED_LIMIT_INFORMATION: i32 = 9;
    /// Programs TennoScope starts (its WebView2, Tesseract, a browser opened from its window) stay
    /// out of the job: only TennoScope itself ends with MyOrbiter, as on Linux, where only it is
    /// sent SIGTERM.
    const JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK: u32 = 0x1000;
    /// When the last handle to the job closes, every process in it is ended.
    const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x2000;

    /// `JOBOBJECT_BASIC_LIMIT_INFORMATION`.
    #[repr(C)]
    #[derive(Default)]
    struct BasicLimits {
        per_process_user_time_limit: i64,
        per_job_user_time_limit: i64,
        limit_flags: u32,
        minimum_working_set_size: usize,
        maximum_working_set_size: usize,
        active_process_limit: u32,
        affinity: usize,
        priority_class: u32,
        scheduling_class: u32,
    }

    /// `IO_COUNTERS`.
    #[repr(C)]
    #[derive(Default)]
    struct IoCounters {
        read_operation_count: u64,
        write_operation_count: u64,
        other_operation_count: u64,
        read_transfer_count: u64,
        write_transfer_count: u64,
        other_transfer_count: u64,
    }

    /// `JOBOBJECT_EXTENDED_LIMIT_INFORMATION`.
    #[repr(C)]
    #[derive(Default)]
    struct ExtendedLimits {
        basic: BasicLimits,
        io: IoCounters,
        process_memory_limit: usize,
        job_memory_limit: usize,
        peak_process_memory_used: usize,
        peak_job_memory_used: usize,
    }

    // The sizes Windows expects (`sizeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION)`), checked when
    // MyOrbiter is built for Windows.
    #[cfg(target_pointer_width = "64")]
    const _: () = assert!(std::mem::size_of::<ExtendedLimits>() == 144);
    #[cfg(target_pointer_width = "32")]
    const _: () = assert!(std::mem::size_of::<ExtendedLimits>() == 112);

    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(desired_access: u32, inherit_handle: i32, process_id: u32) -> Handle;
        fn TerminateProcess(process: Handle, exit_code: u32) -> i32;
        fn CloseHandle(object: Handle) -> i32;
        fn CreateJobObjectW(job_attributes: *const c_void, name: *const u16) -> Handle;
        fn SetInformationJobObject(job: Handle, class: i32, information: *const c_void, length: u32) -> i32;
        fn AssignProcessToJobObject(job: Handle, process: Handle) -> i32;
    }

    /// Ends the process `pid` (already checked to be the TennoScope MyOrbiter started).
    pub fn terminate(pid: u32) {
        // SAFETY: no pointers are passed; the handle is checked before use and closed once.
        unsafe {
            let process = OpenProcess(PROCESS_TERMINATE, 0, pid);
            if process.is_null() {
                log::warn!(target: "myorbiter::tennoscope", "couldn't open TennoScope (pid {pid}) to stop it: {}", std::io::Error::last_os_error());
                return;
            }
            if TerminateProcess(process, 1) == 0 {
                log::warn!(target: "myorbiter::tennoscope", "couldn't stop TennoScope (pid {pid}): {}", std::io::Error::last_os_error());
            }
            CloseHandle(process);
        }
    }

    /// The job, made the first time it's needed and never closed by MyOrbiter: Windows closes the
    /// handle as MyOrbiter's process ends, and that ends what is in the job. The handle isn't
    /// inheritable, so no program MyOrbiter starts holds it open. None if Windows wouldn't make one.
    fn job() -> Option<Handle> {
        static JOB: OnceLock<Option<usize>> = OnceLock::new();
        let made = JOB.get_or_init(|| {
            // SAFETY: null attributes and name are allowed; `limits` outlives the call and its
            // size is the one passed; the handle is closed if it can't be set up.
            unsafe {
                let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if job.is_null() {
                    log::warn!(target: "myorbiter::tennoscope", "couldn't make a job object: {}", std::io::Error::last_os_error());
                    return None;
                }
                let mut limits = ExtendedLimits::default();
                limits.basic.limit_flags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK;
                let set = SetInformationJobObject(
                    job,
                    EXTENDED_LIMIT_INFORMATION,
                    &limits as *const ExtendedLimits as *const c_void,
                    std::mem::size_of::<ExtendedLimits>() as u32,
                );
                if set == 0 {
                    log::warn!(target: "myorbiter::tennoscope", "couldn't set up the job object: {}", std::io::Error::last_os_error());
                    CloseHandle(job);
                    return None;
                }
                Some(job as usize)
            }
        });
        made.map(|h| h as Handle)
    }

    /// Puts a TennoScope MyOrbiter just started in the job, so it ends when MyOrbiter does. If that
    /// fails (MyOrbiter itself runs in a job that allows no other), `stop` still ends it on a
    /// normal quit.
    pub fn end_with_myorbiter(child: &mut std::process::Child) {
        let Some(job) = job() else { return };
        // SAFETY: both handles are valid: the job's for the life of the process, the child's
        // while `child` is borrowed.
        let added = unsafe { AssignProcessToJobObject(job, child.as_raw_handle() as Handle) } != 0;
        // A hand-off process (`ask`) may already have passed its request over and exited.
        if !added && matches!(child.try_wait(), Ok(None)) {
            log::warn!(target: "myorbiter::tennoscope", "TennoScope (pid {}) won't end with MyOrbiter if MyOrbiter is killed: {}", child.id(), std::io::Error::last_os_error());
        }
    }
}

/// Variables MyOrbiter's own AppImage sets for itself (its folder, and paths inside it), taken off
/// a program it starts: TennoScope is an AppImage of its own and must find its own libraries, not
/// MyOrbiter's, and the system's programs (the file manager) must find the system's. The GTK hook
/// also forces its own theme (`GTK_THEME`, set beside `GTK_DATA_PREFIX=$APPDIR`) and puts
/// `$APPDIR/usr/share:/usr/share:` in front of the session's `XDG_DATA_DIRS`: both are undone, an
/// `XDG_DATA_DIRS` the session didn't have going back to unset (the spec's default).
#[cfg(target_os = "linux")]
fn scrub_appimage_env(cmd: &mut Command) {
    let Some(appdir) = std::env::var_os("APPDIR").filter(|d| !d.is_empty()) else { return };
    let appdir = appdir.to_string_lossy().into_owned();
    if std::env::var_os("GTK_DATA_PREFIX").is_some_and(|p| p.to_string_lossy() == appdir.as_str()) {
        cmd.env_remove("GTK_THEME");
    }
    for (key, value) in std::env::vars_os() {
        let Some(k) = key.to_str() else { continue };
        if matches!(k, "APPDIR" | "APPIMAGE" | "ARGV0" | "OWD") {
            cmd.env_remove(&key);
            continue;
        }
        let v = value.to_string_lossy();
        if k == "XDG_DATA_DIRS" {
            if let Some(session) = v.strip_prefix(&format!("{appdir}/usr/share:/usr/share:")) {
                match session.split(':').filter(|p| !p.is_empty()).collect::<Vec<_>>() {
                    kept if kept.is_empty() => cmd.env_remove(&key),
                    kept => cmd.env(&key, kept.join(":")),
                };
                continue;
            }
        }
        if !v.contains(&appdir) {
            continue;
        }
        let kept: Vec<&str> = v.split(':').filter(|part| !part.is_empty() && !part.starts_with(&appdir)).collect();
        if kept.is_empty() {
            cmd.env_remove(&key);
        } else {
            cmd.env(&key, kept.join(":"));
        }
    }
}

/// A program started without MyOrbiter's own environment: the WebKit tuning MyOrbiter set for its
/// window, and on Linux its AppImage's paths (`scrub_appimage_env`). Its input and output go
/// nowhere.
pub(crate) fn plain_command(bin: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut cmd = Command::new(bin);
    cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    for key in crate::env_set_by_myorbiter() {
        cmd.env_remove(key);
    }
    #[cfg(target_os = "linux")]
    scrub_appimage_env(&mut cmd);
    cmd
}

/// A TennoScope process (`plain_command`). The one inside MyOrbiter is told so (`ORBITER_BUNDLED`):
/// its own updater then stands down, as MyOrbiter brings its updates.
fn launch(bin: &Path, bundled: bool) -> Command {
    let mut cmd = plain_command(bin);
    if bundled {
        cmd.env("ORBITER_BUNDLED", "1");
    }
    // TennoScope's own switch: its overlay on a solid background instead of a transparent one.
    if OPAQUE_OVERLAY.load(std::sync::atomic::Ordering::Relaxed) {
        cmd.env("TENNOSCOPE_OPAQUE_OVERLAY", "1");
    }
    cmd
}

static OPAQUE_OVERLAY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
pub fn set_opaque_overlay(on: bool) {
    OPAQUE_OVERLAY.store(on, std::sync::atomic::Ordering::Relaxed);
}

/// How long a second TennoScope has to pass its request over and exit.
const HAND_OFF: Duration = Duration::from_secs(3);
/// How long a hand-off still up beside another TennoScope is looked at (`watch_hand_off`).
const HAND_OFF_WATCH: Duration = Duration::from_secs(120);
/// What a request gets while `stop` is ending the TennoScope.
const STOPPING: &str = "TennoScope is being stopped; try again once it has started again.";

impl Companion {
    /// Notes where the TennoScope inside this build is expected (in its resource folder), kept even
    /// when the file isn't there: it may be restored later (`bundled_gone`).
    pub fn set_bundled(&self, path: Option<PathBuf>) {
        *lock(&self.bundled) = path;
        self.bundled_gone();
    }

    /// Notes whether this build was installed with a TennoScope inside it (`carries_copy`).
    pub fn expect_bundled(&self, yes: bool) {
        self.bundled_expected.store(yes, Ordering::Relaxed);
    }

    /// Where the copy inside MyOrbiter is expected, if it is gone (`bundled_gone_at`). The log says
    /// so once when it goes missing, and once when it is back.
    fn bundled_gone(&self) -> Option<PathBuf> {
        let expected = lock(&self.bundled).clone();
        let gone = bundled_gone_at(expected.as_deref()).map(Path::to_path_buf);
        if self.bundled_gone_logged.swap(gone.is_some(), Ordering::Relaxed) != gone.is_some() {
            match (&gone, &expected) {
                (Some(p), _) => log::warn!(target: "myorbiter::tennoscope", "the TennoScope inside MyOrbiter is missing at {}", p.display()),
                (None, Some(p)) => log::info!(target: "myorbiter::tennoscope", "the TennoScope inside MyOrbiter is back at {}", p.display()),
                (None, None) => {}
            }
        }
        gone
    }

    /// The status's `bundled_path` and `bundled_missing`, given whether any TennoScope was found.
    fn bundled_view(&self, found: bool) -> (Option<String>, bool) {
        let path = lock(&self.bundled).as_ref().map(|p| p.display().to_string());
        let chosen = lock(&self.custom).as_deref().map(str::trim).is_some_and(|c| !c.is_empty());
        (path, !found && !chosen && self.bundled_gone().is_some())
    }

    /// The error for no TennoScope found: why the program chosen in Settings can't be started
    /// (it was removed or moved since), the missing-copy message when the copy inside MyOrbiter is
    /// gone and no program is chosen, the one that says to install MyOrbiter again when a build
    /// installed with a copy has none at all, else the one that points to Settings.
    fn not_found(&self) -> String {
        let chosen = lock(&self.custom).clone().filter(|c| !c.trim().is_empty());
        if let Some(Err(why)) = chosen.as_deref().map(check_custom) {
            return chosen_gone_message(&why);
        }
        match self.bundled_gone() {
            Some(p) if self.bundled_view(false).1 => missing_message(&p),
            _ if chosen.is_none() && self.bundled_expected.load(Ordering::Relaxed) => lost_message(lock(&self.bundled).as_deref()),
            _ => NOT_FOUND.into(),
        }
    }

    /// Reads the program chosen in Settings from `file` (MyOrbiter's config folder), written only
    /// after a choice in the native file dialog (`tennoscope_choose_program`). Nothing the page
    /// saves names it: older versions' `tennoscope.path` in the page's settings isn't taken over.
    pub fn load_custom(&self, file: PathBuf) {
        let kept = fs::read_to_string(&file).ok().map(|text| text.trim().to_owned()).filter(|k| !k.is_empty());
        // Checked again as it's read: only a program named like TennoScope, whatever the file says.
        // One that isn't there any more is dropped, and the status says so (`custom_dropped`).
        let dropped = kept.as_deref().and_then(|k| check_custom(k).err());
        if let Some(why) = &dropped {
            log::warn!(target: "myorbiter::tennoscope", "the program chosen in Settings can't be started, so MyOrbiter finds TennoScope itself: {why}");
        }
        *lock(&self.custom_dropped) = dropped;
        *lock(&self.custom) = kept.filter(|k| check_custom(k).is_ok());
        *lock(&self.custom_file) = Some(file);
    }

    /// Sets the program (None or empty: find it), once it passes `check_custom`, and keeps it for
    /// the next start. Called with a path only from the native file dialog.
    pub fn set_custom(&self, path: Option<&str>) -> Result<(), String> {
        let path = path.map(str::trim).filter(|p| !p.is_empty());
        let value = match path {
            Some(p) => Some(check_custom(p)?.display().to_string()),
            None => None,
        };
        if let Some(file) = lock(&self.custom_file).as_ref() {
            crate::write_atomic(file, value.as_deref().unwrap_or("").as_bytes(), true).map_err(|e| format!("couldn't keep the path: {e}"))?;
        }
        log::info!(target: "myorbiter::tennoscope", "program set to {}", value.as_deref().unwrap_or("(found by MyOrbiter)"));
        // A different program starts over: what the last one did says nothing about it.
        lock(&self.relaunch).reset();
        *lock(&self.custom) = value;
        *lock(&self.custom_dropped) = None;
        Ok(())
    }

    fn binary(&self) -> Option<(PathBuf, bool)> {
        let custom = lock(&self.custom).clone();
        let bundled = lock(&self.bundled).clone();
        let own_only = own_copy_only(self.bundled_expected.load(Ordering::Relaxed), crate::version(), bundled.as_deref());
        let path = std::env::var_os("PATH").filter(|_| !own_only);
        let bin = find_binary(custom.as_deref(), bundled.as_deref(), path.as_deref())?;
        let is_bundled = bundled.as_deref() == Some(bin.as_path());
        Some((bin, is_bundled))
    }

    /// Picks up a TennoScope an earlier MyOrbiter started (say MyOrbiter was closed from the terminal).
    /// Only if it is still that same process: a pid reused by something else is never adopted.
    pub fn adopt(&self) {
        let text = pid_file().and_then(|f| fs::read_to_string(f).ok()).unwrap_or_default();
        let Some(noted) = parse_pid_file(&text) else {
            remember(None, false);
            return;
        };
        if adoptable(noted) {
            log::info!(target: "myorbiter::tennoscope", "adopted the TennoScope an earlier MyOrbiter started (pid {})", noted.pid);
            *lock(&self.started) = Some(noted);
            self.started_bundled.store(pid_file_bundled(&text), Ordering::SeqCst);
            // Its real start time isn't known; it ran before this MyOrbiter did, so it counts as steady.
            let now = Instant::now();
            lock(&self.relaunch).running(noted.pid, now.checked_sub(STEADY).unwrap_or(now));
        } else {
            remember(None, false);
        }
    }

    pub fn status(&self) -> Status {
        let live = running();
        let mut started = lock(&self.started);
        if let Some(p) = started.filter(|p| !alive(*p)) {
            *started = None;
            remember(None, false);
            // One MyOrbiter didn't start itself (adopted, or a hand-off that became TennoScope) has
            // no thread waiting for it: its end is noticed here.
            let ended = lock(&self.relaunch).exited(p.pid, Instant::now());
            if let Some((ran, tries, next)) = ended {
                log_end(&format!("TennoScope (pid {}) ended on its own after {} s", p.pid, ran.as_secs()), tries, &next);
            }
        }
        let found = self.binary();
        let (bundled_path, bundled_missing) = self.bundled_view(found.is_some());
        let running = !live.is_empty() || started.is_some();
        let report = read_report(&live);
        {
            let next = Seen::of(running, &report);
            let mut seen = lock(&self.seen);
            for line in next.changes(&seen) {
                log::info!(target: "myorbiter::tennoscope", "{line}");
            }
            *seen = next;
        }
        Status {
            binary: found.as_ref().map(|(p, _)| p.display().to_string()),
            bundled_path,
            bundled_missing,
            bundled_expected: self.bundled_expected.load(Ordering::Relaxed),
            custom: lock(&self.custom).clone(),
            bundled: found.is_some_and(|(_, b)| b),
            supported: SUPPORTED,
            // The one MyOrbiter just started counts while it's still turning into TennoScope.
            running,
            started_by_myorbiter: started.is_some(),
            started_bundled: started.is_some() && self.started_bundled.load(Ordering::SeqCst),
            custom_dropped: lock(&self.custom_dropped).clone(),
            no_report: report.as_ref().err().map(NoReport::code),
            report: report.ok(),
            restart: lock(&self.relaunch).view(Instant::now()),
        }
    }

    /// Starts TennoScope in the background unless one is already running. Without `force` (the page's
    /// routine check every 15 s) it doesn't start one while MyOrbiter waits out a restart, or once
    /// the TennoScope has ended `MAX_TRIES` times in a row (see `Relaunch`); `force` (the player
    /// pressed Start) starts it whatever came before, and starts the count over. It waits for a
    /// `stop` under way (the same lock), so nothing starts while `stop` waits for the old one to go.
    pub fn start(&self, force: bool) -> Result<Status, String> {
        let _one_at_a_time = lock(&self.starting);
        if !SUPPORTED {
            return Err("TennoScope doesn't run on macOS.".into());
        }
        if !self.any_running() {
            {
                let mut relaunch = lock(&self.relaunch);
                if force {
                    relaunch.reset();
                } else if relaunch.may_start(Instant::now()).is_err() {
                    drop(relaunch);
                    return Ok(self.status());
                }
            }
            let (bin, bundled) = self.binary().ok_or_else(|| self.not_found())?;
            self.spawn_tracked(&bin, bundled, true)?;
        }
        Ok(self.status())
    }

    /// A TennoScope runs: one by its name, or the one MyOrbiter started (an AppImage takes a moment
    /// to carry TennoScope's name).
    fn any_running(&self) -> bool {
        !running().is_empty() || lock(&self.started).is_some_and(alive)
    }

    /// Starts TennoScope as the one MyOrbiter keeps: noted (and its pid file written), in the job on
    /// Windows, closed when MyOrbiter closes, and waited for so how it ended is counted
    /// (`Relaunch`). `background`: with `--background`, else with its window. Called with
    /// `starting` held.
    fn spawn_tracked(&self, bin: &Path, bundled: bool, background: bool) -> Result<(), String> {
        let mut cmd = launch(bin, bundled);
        if background {
            cmd.arg("--background");
        }
        let mut child = match cmd.spawn() {
            Ok(child) => child,
            Err(e) => {
                log::error!(target: "myorbiter::tennoscope", "couldn't start {}: {e}", bin.display());
                let why = format!("Couldn't start {}: {e}", bin.display());
                let (tries, next) = lock(&self.relaunch).failed(why.clone(), Instant::now());
                log_end("TennoScope didn't start", tries, &next);
                return Err(why);
            }
        };
        let pid = child.id();
        log::info!(target: "myorbiter::tennoscope", "started {}{}{} (pid {pid})", bin.display(), if bundled { ", the one inside MyOrbiter" } else { "" }, if background { "" } else { ", with its window" });
        #[cfg(windows)]
        win::end_with_myorbiter(&mut child);
        lock(&self.relaunch).running(pid, Instant::now());
        let started = proc_of(pid);
        *lock(&self.started) = started;
        self.started_bundled.store(bundled, Ordering::SeqCst);
        remember(started, bundled);
        // Waited for in the background, so it never lingers as a zombie, and so how it ended
        // (a code, or the signal that ended it) is in the log.
        let slot = Arc::clone(&self.started);
        let relaunch = Arc::clone(&self.relaunch);
        std::thread::spawn(move || {
            let how = match child.wait() {
                Ok(status) => describe_exit(status.code(), signal_of(&status)),
                Err(e) => format!("couldn't be waited for ({e})"),
            };
            let ended = lock(&relaunch).exited(pid, Instant::now());
            {
                let mut slot = lock(&slot);
                if slot.is_some_and(|p| p.pid == pid) {
                    *slot = None;
                    remember(None, false);
                }
            }
            match ended {
                Some((ran, tries, next)) => log_end(&format!("TennoScope (pid {pid}) {how} after {} s, and MyOrbiter hadn't stopped it", ran.as_secs()), tries, &next),
                None => log::info!(target: "myorbiter::tennoscope", "TennoScope (pid {pid}) {how}"),
            }
        });
        Ok(())
    }

    /// Opens TennoScope's own window: a running TennoScope raises it (the process started for that
    /// hands over and exits); with none running, TennoScope starts with its window as the one
    /// MyOrbiter keeps, as Start would, so it too closes with MyOrbiter.
    pub fn show(&self) -> Result<(), String> {
        let _one_at_a_time = lock(&self.starting);
        let (bin, bundled) = self.binary().ok_or_else(|| self.not_found())?;
        log::info!(target: "myorbiter::tennoscope", "asked to open TennoScope's window");
        if !self.any_running() {
            // The player asked for it: what came before says nothing about this start.
            lock(&self.relaunch).reset();
            return self.spawn_tracked(&bin, bundled, false);
        }
        let child = launch(&bin, bundled)
            .spawn()
            .map_err(|e| format!("Couldn't start {}: {e}", bin.display()))?;
        self.watch_hand_off(child, bundled);
        Ok(())
    }

    /// Hands a request to the running TennoScope: starting it again with the flag passes it over
    /// (single instance) and the new process exits at once.
    pub fn ask(&self, arg: &str) -> Result<(), String> {
        if !allowed_ask(arg) {
            return Err(format!("Unknown request {arg}"));
        }
        // While `stop` ends the TennoScope, a hand-off would find it gone and carry on as a new one:
        // refused at once rather than waiting out `stop` (which holds the start lock).
        if self.stopping.load(Ordering::SeqCst) {
            return Err(STOPPING.into());
        }
        // With the start lock, so `stop` can't begin between the look and the hand-off.
        let _one_at_a_time = lock(&self.starting);
        if !self.any_running() {
            return Err("TennoScope isn't running.".into());
        }
        let (bin, bundled) = self.binary().ok_or_else(|| ask_without_program(self.bundled_gone().as_deref()))?;
        let child = launch(&bin, bundled)
            .arg(arg)
            .spawn()
            .map_err(|e| format!("Couldn't reach TennoScope: {e}"))?;
        log::info!(target: "myorbiter::tennoscope", "asked {arg}");
        self.watch_hand_off(child, bundled);
        Ok(())
    }

    /// Waits for a process started to pass something to the running TennoScope. Normally it hands
    /// it over and exits at once. If the TennoScope it was meant for closed in the meantime, it
    /// becomes TennoScope itself (hidden, carrying out the request): then it's one MyOrbiter
    /// started, and MyOrbiter closes it like the first. Still up after `HAND_OFF` beside another
    /// TennoScope, it is still handing over (`kept_after_hand_off`): looked at again each second
    /// until it exits or the other one has closed, for `HAND_OFF_WATCH` at most, and then only
    /// waited for. Never kept while `stop` is under way (its pid file would be removed as `stop`
    /// ends): looked at again once `stop` is done.
    fn watch_hand_off(&self, mut child: std::process::Child, bundled: bool) {
        // In the job too: if it becomes TennoScope, it is one MyOrbiter started.
        #[cfg(windows)]
        win::end_with_myorbiter(&mut child);
        let started = Arc::clone(&self.started);
        let started_bundled = Arc::clone(&self.started_bundled);
        let stopping = Arc::clone(&self.stopping);
        let relaunch = Arc::clone(&self.relaunch);
        std::thread::spawn(move || {
            let me = child.id();
            let began = Instant::now();
            loop {
                if !matches!(child.try_wait(), Ok(None)) {
                    return;
                }
                let now = Instant::now();
                let after = now.saturating_duration_since(began);
                if after >= HAND_OFF_WATCH {
                    log::info!(target: "myorbiter::tennoscope", "a TennoScope started to pass on a request is still up beside another after {} s; MyOrbiter doesn't keep it", after.as_secs());
                    break;
                }
                if after >= HAND_OFF && kept_after_hand_off(me, &running()) {
                    if let Some(p) = proc_of(me) {
                        // Under the slot's lock: `stop` sets `stopping` before it takes the slot.
                        let mut slot = lock(&started);
                        if !stopping.load(Ordering::SeqCst) {
                            if !slot.is_some_and(alive) {
                                *slot = Some(p);
                                started_bundled.store(bundled, Ordering::SeqCst);
                                remember(Some(p), bundled);
                                lock(&relaunch).running(p.pid, Instant::now());
                                log::info!(target: "myorbiter::tennoscope", "the TennoScope started to pass on a request stayed up: it is the one MyOrbiter keeps (pid {})", p.pid);
                            }
                            break;
                        }
                    }
                }
                std::thread::sleep(Duration::from_millis(if after < HAND_OFF { 100 } else { 1000 }));
            }
            let _ = child.wait();
        });
    }

    /// Stops the TennoScope MyOrbiter started (and only that one): SIGTERM on Unix, so it can quit
    /// cleanly; on Windows `TerminateProcess`, a hard stop as `taskkill /F` was before. It holds the
    /// start lock, so no start, window or request begins while it waits for the old one to go, and
    /// `stopping` holds requests and hand-offs off until it returns. One still running after
    /// `STOP_WAIT` stays noted, pid file and all: the next MyOrbiter adopts it and closes it then,
    /// and a later `stop` here asks it again without waiting again.
    pub fn stop(&self) {
        let _one_at_a_time = lock(&self.starting);
        let _stopping = Flag::raise(&self.stopping);
        // Before anything else: its end from here on is MyOrbiter's doing, not one to count.
        lock(&self.relaunch).stopped();
        let Some(p) = lock(&self.started).take() else { return };
        log::info!(target: "myorbiter::tennoscope", "stopping the TennoScope MyOrbiter started");
        if alive(p) {
            terminate(p.pid);
            // Asking isn't the same as it being gone: on Windows the process ends a moment after
            // TerminateProcess returns, and until then its files are locked. The installer that
            // runs right after this (updates.rs) would stop on "can't write tennoscope.exe".
            let waited = *lock(&self.wont_stop) == Some(p);
            let until = std::time::Instant::now() + if waited { Duration::ZERO } else { STOP_WAIT };
            while alive(p) && std::time::Instant::now() < until {
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            if alive(p) {
                if !waited {
                    log::warn!(target: "myorbiter::tennoscope", "TennoScope (pid {}) was still running {} s after being asked to stop; it stays noted, so the next MyOrbiter closes it", p.pid, STOP_WAIT.as_secs());
                }
                *lock(&self.wont_stop) = Some(p);
                let mut slot = lock(&self.started);
                if slot.is_none() {
                    *slot = Some(p);
                }
                return;
            }
        }
        remember(None, false);
    }
}

/// Raised while it lives, lowered when it is dropped (however the function holding it returns).
struct Flag<'a>(&'a AtomicBool);

impl<'a> Flag<'a> {
    fn raise(flag: &'a AtomicBool) -> Self {
        flag.store(true, Ordering::SeqCst);
        Flag(flag)
    }
}

impl Drop for Flag<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn secs(n: u64) -> Duration {
        Duration::from_secs(n)
    }

    #[test]
    fn a_helper_that_keeps_ending_is_started_again_after_longer_waits_and_then_left() {
        let t0 = Instant::now();
        let mut r = Relaunch::default();
        assert_eq!(r.may_start(t0), Ok(()), "the first start is never held");
        // Four starts in a row, each ended within two minutes of starting.
        r.running(100, t0);
        let (_, tries, next) = r.exited(100, t0 + secs(2)).unwrap();
        assert_eq!((tries, next), (1, Next::After(secs(15))));
        assert_eq!(r.may_start(t0 + secs(5)), Err(Held::Waiting(secs(12))), "the routine check waits");
        assert_eq!(r.may_start(t0 + secs(17)), Ok(()));
        r.running(101, t0 + secs(17));
        let (_, tries, next) = r.exited(101, t0 + secs(18)).unwrap();
        assert_eq!((tries, next), (2, Next::After(secs(30))));
        r.running(102, t0 + secs(50));
        let (_, tries, next) = r.exited(102, t0 + secs(51)).unwrap();
        assert_eq!((tries, next), (3, Next::After(secs(60))));
        r.running(103, t0 + secs(112));
        let (_, tries, next) = r.exited(103, t0 + secs(113)).unwrap();
        assert_eq!((tries, next), (4, Next::GiveUp));
        assert_eq!(r.may_start(t0 + secs(100_000)), Err(Held::GaveUp), "however long it waits");
        let view = r.view(t0 + secs(200));
        assert!(view.gave_up && view.retry_in_ms.is_none());
        // The player pressing Start begins again.
        r.reset();
        assert_eq!(r.may_start(t0 + secs(200)), Ok(()));
        assert_eq!(r.view(t0 + secs(200)).tries, 0);
    }

    #[test]
    fn a_run_that_lasted_is_one_crash_to_start_over_from() {
        let t0 = Instant::now();
        let mut r = Relaunch::default();
        for round in 0..10u32 {
            let at = t0 + secs(u64::from(round) * 4000);
            r.running(round, at);
            // An hour of running, then it ends by itself: restarted after the first wait, always,
            // and not one of the quick ends in a row.
            let (_, tries, next) = r.exited(round, at + secs(3600)).unwrap();
            assert_eq!((tries, next), (0, Next::After(secs(15))), "round {round}");
        }
        assert!(!r.view(t0 + secs(100_000)).gave_up);
    }

    #[test]
    fn after_a_run_that_lasted_it_takes_four_quick_ends_to_give_up() {
        let t0 = Instant::now();
        let mut r = Relaunch::default();
        r.running(1, t0);
        assert_eq!(r.exited(1, t0 + secs(3600)).map(|(_, t, n)| (t, n)), Some((0, Next::After(secs(15)))));
        // Then the start keeps failing (a game update broke it): four quick ends, as the words say.
        let mut at = t0 + secs(3620);
        for (pid, want) in [(2, Next::After(secs(15))), (3, Next::After(secs(30))), (4, Next::After(secs(60)))] {
            r.running(pid, at);
            let (_, tries, next) = r.exited(pid, at + secs(1)).unwrap();
            assert_eq!(next, want, "try {tries}");
            assert!(!r.view(at).gave_up);
            at += secs(100);
        }
        r.running(5, at);
        assert_eq!(r.exited(5, at + secs(1)).map(|(_, t, n)| (t, n)), Some((MAX_TRIES, Next::GiveUp)));
    }

    #[test]
    fn a_start_that_fails_keeps_its_cause_until_a_run_or_start() {
        let t0 = Instant::now();
        let mut r = Relaunch::default();
        let why = "Couldn't start /opt/tennoscope: Operation did not complete successfully because the file contains a virus (os error 225)";
        for n in 1..=MAX_TRIES {
            let (tries, _) = r.failed(why.into(), t0 + secs(u64::from(n)));
            assert_eq!(tries, n);
        }
        let view = r.view(t0 + secs(10));
        assert!(view.gave_up);
        assert_eq!(view.start_error.as_deref(), Some(why), "given up, the cause is still there for the page");
        // A run since clears it: its end is a crash, not this.
        r.reset();
        assert_eq!(r.view(t0).start_error, None, "Start pressed: a new count");
        r.failed(why.into(), t0);
        r.running(9, t0 + secs(20));
        assert_eq!(r.view(t0).start_error, None);
    }

    #[test]
    fn stopping_it_and_the_same_end_seen_twice_count_for_nothing() {
        let t0 = Instant::now();
        let mut r = Relaunch::default();
        r.running(7, t0);
        r.stopped();
        assert!(r.exited(7, t0 + secs(1)).is_none(), "MyOrbiter ended it itself");
        assert_eq!(r.may_start(t0 + secs(1)), Ok(()));
        r.running(8, t0);
        assert!(r.exited(8, t0 + secs(1)).is_some());
        assert!(r.exited(8, t0 + secs(1)).is_none(), "the thread and the status check both see an end: once");
        assert!(r.exited(9, t0 + secs(1)).is_none(), "another process's end isn't this one's");
        // A start that fails counts like a run that ended at once.
        let (tries, next) = r.failed("no".into(), t0 + secs(2));
        assert_eq!((tries, next), (2, Next::After(secs(30))));
    }

    #[test]
    fn the_log_says_how_it_ended() {
        assert_eq!(describe_exit(Some(1), None), "exited with code 1");
        assert_eq!(describe_exit(None, Some(9)), "was ended by signal 9 (SIGKILL)");
        assert_eq!(describe_exit(None, Some(11)), "was ended by signal 11 (SIGSEGV)");
        assert_eq!(describe_exit(None, None), "ended");
    }

    /// A stand-in TennoScope that exits at once, as one that crashes on start does: MyOrbiter's page
    /// checks every 15 s and starts it when it isn't running. Here the waits are milliseconds.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_helper_that_exits_on_start_is_started_a_few_times_then_left() {
        let _env = crate::TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
        let dir = std::env::temp_dir().join(format!("myorbiter-standin-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let marker = dir.join("starts");
        let program = dir.join(PROCESS);
        write_script(&program, &format!("echo \"$@\" >> '{}'\nexit 3", marker.display()));
        let starts = || fs::read_to_string(&marker).map(|t| t.lines().count()).unwrap_or(0);

        let c = Companion::default();
        lock(&c.relaunch).first = Duration::from_millis(30);
        c.set_custom(Some(&program.display().to_string())).unwrap();
        // Until its end has been noted (the thread that waits for it), another check would only see
        // a TennoScope that isn't there; that's all the page does, every 15 s.
        let settled = |c: &Companion| {
            let until = Instant::now() + Duration::from_secs(10);
            while lock(&c.relaunch).current.is_some() && Instant::now() < until {
                std::thread::sleep(Duration::from_millis(5));
            }
        };
        let mut checks = 0;
        while !c.status().restart.gave_up && checks < 1000 {
            c.start(false).unwrap();
            settled(&c);
            std::thread::sleep(Duration::from_millis(15));
            checks += 1;
        }
        let status = c.status();
        assert!(status.restart.gave_up, "it gives up");
        assert_eq!(starts(), MAX_TRIES as usize, "after exactly this many starts, however many checks it took");
        assert_eq!(fs::read_to_string(&marker).unwrap().lines().next(), Some("--background"), "started in the background");
        assert!(!status.running);
        // Left alone: more checks start nothing.
        for _ in 0..20 {
            c.start(false).unwrap();
            std::thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(starts(), MAX_TRIES as usize);
        // Start pressed: it starts again, and the count starts over.
        let status = c.start(true).unwrap();
        settled(&c);
        assert_eq!(starts(), MAX_TRIES as usize + 1);
        assert!(!status.restart.gave_up);
        assert_eq!(c.status().restart.tries, 1);
        // MyOrbiter stopping a TennoScope is not an end to count (nothing of ours runs now).
        c.stop();
        fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn finds_processes_by_name() {
        let root = std::env::temp_dir().join(format!("myorbiter-proc-{}", std::process::id()));
        // A chosen program may be named TennoScope (any case): seen running as it is accepted.
        for (pid, comm, state) in [("101", "tennoscope\n", "S"), ("102", "myorbiter\n", "S"), ("103", "tennoscope\n", "Z"), ("104", "TennoScope\n", "S"), ("105", "tennoscope-evil\n", "S"), ("self", "x\n", "R")] {
            fs::create_dir_all(root.join(pid)).unwrap();
            fs::write(root.join(pid).join("comm"), comm).unwrap();
            fs::write(root.join(pid).join("stat"), format!("{pid} (tenno scope) {state} 1 2 3")).unwrap();
        }
        let mut found = running_in(&root);
        found.sort_unstable();
        assert_eq!(found, vec![101, 104]);
        for name in ["tennoscope", "TennoScope", "TENNOSCOPE.EXE"] {
            assert!(tennoscope_name(name) && program_allowed(&Path::new("/x").join(name)), "{name}");
        }
        assert!(running_in(Path::new("/nonexistent")).is_empty());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn the_log_says_what_tennoscope_answered_once_per_change() {
        let report = |access: &str, game: bool, reader: (&str, &str)| -> Result<serde_json::Value, NoReport> {
            Ok(serde_json::json!({ "at": 1, "setup": { "access_mode": access }, "game_running": game, "health": { "game_reader": { "state": reader.0, "message": reader.1 }, "catalog": { "state": "ready", "message": "Item data up to date" } }, "last_error": null }))
        };
        let start = Seen::default();
        // Started, and nothing written yet: said once, with why.
        let silent = Seen::of(true, &Err(NoReport::NoFile));
        assert_eq!(silent.changes(&start), ["TennoScope is running", "no report from TennoScope: it hasn't written one"]);
        assert!(Seen::of(true, &Err(NoReport::NoFile)).changes(&silent).is_empty(), "the same again says nothing");
        let stale = Seen::of(true, &Err(NoReport::Stale(40)));
        assert_eq!(stale.changes(&silent), ["no report from TennoScope: its last report is 40 s old"]);
        assert!(Seen::of(true, &Err(NoReport::Stale(55))).changes(&stale).is_empty(), "older still is the same change");
        // The first report: everything in it, once.
        let first = Seen::of(true, &report("overlay", false, ("idle", "Warframe is not running")));
        assert_eq!(first.changes(&silent), ["TennoScope's report received", "TennoScope's access mode: overlay", "TennoScope doesn't see Warframe running", "TennoScope's game reader: idle (Warframe is not running)"]);
        // Full access granted, the game seen, the read done.
        let full = Seen::of(true, &report("full", true, ("ready", "Inventory synchronized from warframe-memory")));
        assert_eq!(full.changes(&first), ["TennoScope's access mode: full", "TennoScope sees Warframe running", "TennoScope's game reader: ready (Inventory synchronized from warframe-memory)"]);
        assert!(full.changes(&full).is_empty());
        // A read refused by the system, and a request turned down.
        let refused = Seen::of(true, &Ok(serde_json::json!({ "at": 1, "setup": { "access_mode": "full" }, "game_running": true, "health": { "game_reader": { "state": "failed", "message": "permission denied while reading Warframe process 12" }, "catalog": { "state": "failed", "message": "No valid WFCD catalog is available" } }, "last_error": { "at": 5, "message": "access mode is already changing" } })));
        assert_eq!(refused.changes(&full), ["TennoScope's game reader: failed (permission denied while reading Warframe process 12)", "TennoScope's item data: failed (No valid WFCD catalog is available)", "TennoScope turned a request down: access mode is already changing"]);
        // It ends: said, and nothing about a report it can't write.
        assert_eq!(Seen::of(false, &Err(NoReport::NoFile)).changes(&refused), ["TennoScope isn't running"]);
    }

    /// An empty or relative entry in PATH (`/usr/bin:` or `.`) is the current folder, which may be
    /// one someone else can write: TennoScope is never looked for there.
    #[cfg(unix)]
    #[test]
    fn the_search_on_path_takes_absolute_folders_only() {
        let found = on_path(std::ffi::OsStr::new(":/usr/bin::.:bin:../x:/opt/tools/"));
        assert_eq!(found, vec![PathBuf::from("/usr/bin").join(PROCESS), PathBuf::from("/opt/tools/").join(PROCESS)]);
        assert!(on_path(std::ffi::OsStr::new(":")).is_empty(), "{:?}", on_path(std::ffi::OsStr::new(":")));
        assert!(on_path(std::ffi::OsStr::new("")).is_empty());
    }

    #[test]
    fn a_status_file_can_not_start_a_line_of_its_own() {
        // Any process of the player's can write the status file: a line break in one of its texts
        // would write a line of its choosing into MyOrbiter's log.
        let forged = "x\n[2026-11-04][10:00:00][market][INFO] PATCH /v2/order/1: ok\r[app]";
        let seen = Seen::of(true, &Ok(serde_json::json!({ "at": 1, "setup": { "access_mode": forged }, "game_running": true, "health": { "game_reader": { "state": forged, "message": forged }, "catalog": { "state": forged, "message": forged } }, "last_error": { "at": 5, "message": forged } })));
        let lines = seen.changes(&Seen::default());
        assert_eq!(lines.len(), 7, "{lines:?}");
        for line in &lines {
            assert!(!line.contains(|c: char| c.is_control()), "{line:?}");
        }
        assert!(lines.contains(&"TennoScope turned a request down: x [2026-11-04][10:00:00][market][INFO] PATCH /v2/order/1: ok [app]".to_string()), "{lines:?}");
        // Each text stays short, as the messages already were.
        let long = "y".repeat(5000);
        let seen = Seen::of(true, &Ok(serde_json::json!({ "at": 1, "setup": { "access_mode": long }, "health": { "game_reader": { "state": long, "message": long } } })));
        assert!(seen.changes(&Seen::default()).iter().all(|l| l.chars().count() < 500), "{:?}", seen.changes(&Seen::default()));
    }

    #[test]
    fn a_report_dated_ahead_of_the_clock_is_not_fresh() {
        let dir = std::env::temp_dir().join(format!("myorbiter-report-ahead-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(STATUS_FILE), r#"{"at": 100000, "pid": 7, "game_running": true}"#).unwrap();
        assert!(read_report_in(&dir, &[7], 100_000).is_some(), "written this very moment");
        // Written before the clock was set back a minute: not fresh until real time catches up.
        assert!(read_report_in(&dir, &[7], 40_000).is_none(), "a minute ahead");
        assert!(read_report_in(&dir, &[7], 99_999).is_none(), "a millisecond ahead");
        assert_eq!(report_in(&dir, &[7], 40_000), Err(NoReport::Ahead(60)));
        assert_eq!(report_in(&dir, &[7], 99_999), Err(NoReport::Ahead(1)));
        assert_eq!(NoReport::Ahead(60).words(), "its last report is dated 60 s ahead of the clock (the clock was set back since)");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn report_must_be_fresh_and_alive() {
        let dir = std::env::temp_dir().join(format!("myorbiter-report-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        assert!(read_report_in(&dir, &[7], 1_000).is_none(), "no file");
        fs::write(dir.join(STATUS_FILE), r#"{"at": 100000, "pid": 7, "game_running": true}"#).unwrap();
        assert!(read_report_in(&dir, &[7], 105_000).is_some());
        assert!(read_report_in(&dir, &[7], 200_000).is_none(), "stale");
        assert!(read_report_in(&dir, &[8], 105_000).is_none(), "written by a TennoScope that has gone");
        assert_eq!(report_in(&dir, &[8], 105_000), Err(NoReport::Gone));
        assert_eq!(report_in(&dir, &[7], 200_000), Err(NoReport::Stale(100)));
        fs::write(dir.join(STATUS_FILE), "{not json").unwrap();
        assert_eq!(report_in(&dir, &[7], 105_000), Err(NoReport::Unreadable));
        fs::remove_file(dir.join(STATUS_FILE)).unwrap();
        assert_eq!(report_in(&dir, &[7], 105_000), Err(NoReport::NoFile));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn each_kind_of_missing_report_has_its_own_code_for_the_page() {
        let kinds = [NoReport::NoFolder, NoReport::NoFile, NoReport::Unreadable, NoReport::Stale(40), NoReport::Ahead(3), NoReport::Gone];
        let codes: Vec<&str> = kinds.iter().map(NoReport::code).collect();
        assert_eq!(codes, ["no_folder", "no_file", "unreadable", "stale", "ahead", "gone"]);
        // A stale report is one kind however old it is.
        assert_eq!(NoReport::Stale(900).code(), NoReport::Stale(16).code());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn start_time_tells_reused_pids_apart() {
        let root = std::env::temp_dir().join(format!("myorbiter-stat-{}", std::process::id()));
        fs::create_dir_all(root.join("42")).unwrap();
        // The name may hold spaces and parentheses; field 22 is counted after the last ')'.
        let fields: Vec<String> = (3..=25).map(|n| if n == 3 { "S".into() } else { n.to_string() }).collect();
        fs::write(root.join("42/stat"), format!("42 (tenno (x) scope) {}", fields.join(" "))).unwrap();
        assert_eq!(start_time_in(&root, 42), Some(22));
        assert_eq!(start_time_in(&root, 43), None);
        assert_eq!(parse_pid_file("42 22\n"), Some(Proc { pid: 42, start: 22 }));
        assert_eq!(parse_pid_file("42"), None, "an old pid file without a start time isn't trusted");
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn only_known_requests_pass() {
        assert!(allowed_ask("--sync"));
        assert!(allowed_ask("--authorize-capture"));
        assert!(allowed_ask("--access=full") && allowed_ask("--access=overlay"));
        assert!(!allowed_ask("--access=companion"), "MyOrbiter turns Full off to Overlay, never further");
        assert!(!allowed_ask("--presence=ingame"), "MyOrbiter sets your status itself");
        assert!(!allowed_ask("--background"));
        assert!(!allowed_ask("; rm -rf ~"));
    }

    /// A program path with a TennoScope name that is absolute on every platform (under the temp
    /// folder, so it carries a drive on Windows, where `/definitely/…` is not absolute) and names
    /// no file: `check_custom` gets past the full-path, local and name checks and stops at "no such
    /// file". Both are asserted, so a path that stops being absolute fails here, not as a wrong message.
    fn missing_program(tag: &str) -> String {
        let p = std::env::temp_dir().join(format!("myorbiter-no-such-{tag}-{}", std::process::id())).join(PROCESS);
        assert!(p.is_absolute(), "{} must be absolute on this platform", p.display());
        assert!(!p.exists(), "{} must not exist", p.display());
        p.to_str().unwrap().to_owned()
    }

    #[test]
    fn custom_path_wins_must_exist_and_be_tennoscope() {
        let dir = std::env::temp_dir().join(format!("myorbiter-find-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let ts = dir.join(PROCESS);
        fs::write(&ts, b"").unwrap();
        let me = std::env::current_exe().unwrap();
        assert_eq!(find_binary(Some(&missing_program("find")), Some(&me), None), None, "a wrong path in Settings isn't swapped for another");
        assert_eq!(find_binary(Some(ts.to_str().unwrap()), None, None), Some(ts.clone()));
        assert_eq!(find_binary(Some(me.to_str().unwrap()), None, None), None, "a program that isn't TennoScope is never started");
        // No path set: the one inside MyOrbiter comes first.
        assert_eq!(find_binary(None, Some(&me), None), Some(me));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_missing_bundled_copy_is_told_from_a_build_without_one_and_found_again_once_restored() {
        let dir = std::env::temp_dir().join(format!("myorbiter-bundled-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let expected = dir.join("tennoscope").join(PROCESS);
        let c = Companion::default();
        c.set_bundled(Some(expected.clone()));
        let path = |c: &Companion| lock(&c.bundled).clone();
        assert_eq!(path(&c), Some(expected.clone()), "the expected path is kept though the file isn't there");
        // A build that carries no copy: no folder, so nothing is said to be missing, and the old message stays.
        assert_eq!(c.bundled_gone(), None);
        assert_eq!(c.not_found(), NOT_FOUND);
        // The folder is there (its notices stayed), the program isn't: removed after the install.
        fs::create_dir_all(expected.parent().unwrap()).unwrap();
        fs::write(expected.parent().unwrap().join("NOTICE.md"), b"").unwrap();
        assert_eq!(c.bundled_gone(), Some(expected.clone()));
        let said = c.not_found();
        assert_eq!(said, missing_message(&expected));
        assert!(said.contains(expected.to_str().unwrap()) && said.contains("antivirus") && said.contains("quarantine") && said.contains("reinstall"), "{said}");
        assert!(!said.contains("Choose it in Settings"), "{said}");
        assert_eq!(c.bundled_view(false), (Some(expected.display().to_string()), true));
        assert_eq!(c.bundled_view(true), (Some(expected.display().to_string()), false), "another TennoScope was found: nothing is missing");
        // A path chosen in Settings that stopped working is the player's own to fix: said as that.
        let missing = missing_program("bundled");
        *lock(&c.custom) = Some(missing.clone());
        assert_eq!(c.not_found(), chosen_gone_message(&format!("{missing}: there's no such file")));
        assert!(!c.bundled_view(false).1);
        *lock(&c.custom) = None;
        // Restored while MyOrbiter runs: found with no new set_bundled call, and no longer missing.
        fs::write(&expected, b"").unwrap();
        assert_eq!(find_binary(None, path(&c).as_deref(), None), Some(expected.clone()));
        assert_eq!(c.bundled_gone(), None);
        // Removed again: missing again.
        fs::remove_file(&expected).unwrap();
        assert_eq!(c.bundled_gone(), Some(expected.clone()));
        // MyOrbiter couldn't tell its own folder: nothing expected, nothing missing.
        c.set_bundled(None);
        assert_eq!(c.bundled_gone(), None);
        assert_eq!(c.not_found(), NOT_FOUND);
        fs::remove_dir_all(&dir).unwrap();
    }

    /// A build that carries its own TennoScope never takes another program of the name from PATH,
    /// also with its copy, or the copy's whole folder, gone; one without a copy does, as before.
    #[test]
    fn a_build_with_its_own_copy_never_takes_one_from_path() {
        let dir = std::env::temp_dir().join(format!("myorbiter-own-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let (expected, planted) = (dir.join("app/tennoscope").join(PROCESS), dir.join("bin").join(PROCESS));
        fs::create_dir_all(planted.parent().unwrap()).unwrap();
        fs::write(&planted, b"").unwrap();
        let (published, local) = ("0.2.300", env!("CARGO_PKG_VERSION"));
        let found = |expects: bool, version: &str| {
            let path = planted.parent().unwrap().as_os_str();
            let own_only = own_copy_only(expects, version, Some(&expected));
            // A development build of this checkout may hold a TennoScope: found before PATH.
            find_binary(None, Some(&expected), (!own_only).then_some(path)).filter(|p| Some(p) != checkout_build().as_ref())
        };
        let from_path = || Some(planted.clone()).filter(|_| !checkout_build().is_some_and(|p| p.is_file()));
        // The whole folder gone: only a published build is sure to have carried a copy.
        assert_eq!(found(true, published), None, "a published build");
        assert_eq!(found(true, local), from_path(), "bundled here without a copy");
        assert_eq!(found(false, local), from_path(), "a development build, or one run from its folder");
        assert!(own_copy_only(true, published, None), "MyOrbiter couldn't tell its own folder");
        // Only the program gone, its folder still there: any build that has one carried it.
        fs::create_dir_all(expected.parent().unwrap()).unwrap();
        for (expects, version) in [(true, published), (true, local), (false, local)] {
            assert_eq!(found(expects, version), None, "{expects} {version}");
        }
        // Put back: found.
        fs::write(&expected, b"").unwrap();
        assert_eq!(found(true, published), Some(expected.clone()));
        // A program chosen in Settings still goes before either.
        assert_eq!(find_binary(planted.to_str(), Some(&expected), None), Some(planted.clone()));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn an_installed_build_with_no_copy_at_all_says_to_install_again_or_choose_a_program() {
        let dir = std::env::temp_dir().join(format!("myorbiter-lost-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        // The whole tennoscope folder is gone: nothing says the file alone is missing.
        let expected = dir.join("tennoscope").join(PROCESS);
        let c = Companion::default();
        c.set_bundled(Some(expected.clone()));
        c.expect_bundled(true);
        assert_eq!(c.bundled_gone(), None);
        let said = c.not_found();
        assert_eq!(said, lost_message(Some(&expected)));
        assert!(said.contains(expected.to_str().unwrap()), "{said}");
        // The Settings way stays beside it: a build bundled without its copy can't be told from an install.
        assert!(said.contains("or choose its program in Settings, TennoScope"), "{said}");
        assert!(if cfg!(windows) { said.contains("installer again") && said.contains("Windows Security") && said.contains("Protection history") } else { said.contains("Reinstall MyOrbiter") }, "{said}");
        // MyOrbiter couldn't tell its own folder: no place to name, the same way on.
        c.set_bundled(None);
        assert_eq!(c.not_found(), lost_message(None));
        assert!(c.not_found().contains("or choose its program in Settings, TennoScope"));
        // A program chosen in Settings that stopped working is still the player's own to fix. Its
        // path is absolute on every system (a drive on Windows), so it is told as gone, not as a
        // path that isn't a full one.
        let gone = missing_program("lost");
        *lock(&c.custom) = Some(gone.clone());
        assert_eq!(c.not_found(), chosen_gone_message(&format!("{gone}: there's no such file")));
        *lock(&c.custom) = None;
        // The file alone gone, its folder still there: the missing words, as before.
        c.set_bundled(Some(expected.clone()));
        fs::create_dir_all(expected.parent().unwrap()).unwrap();
        assert_eq!(c.not_found(), missing_message(&expected));
        // A build that carries no copy (a development build): the words that point to Settings.
        c.expect_bundled(false);
        fs::remove_dir_all(&dir).unwrap();
        assert_eq!(c.not_found(), NOT_FOUND);
    }

    #[test]
    fn only_a_release_build_made_as_a_bundle_on_linux_or_windows_carries_a_copy() {
        assert!(carries_copy(false, "windows", true));
        assert!(carries_copy(false, "linux", true));
        assert!(!carries_copy(true, "windows", true), "a debug build");
        assert!(!carries_copy(false, "windows", false), "run straight from its folder");
        assert!(!carries_copy(false, "macos", true), "TennoScope doesn't run on macOS");
    }

    #[test]
    fn the_missing_words_name_windows_security_on_windows_only() {
        let said = missing_message(Path::new("/x/tennoscope/tennoscope.exe"));
        assert!(said.contains("antivirus") && said.contains("quarantine") && said.contains("reinstall"), "{said}");
        assert_eq!(said.contains("Windows Security: Virus & threat protection, then Protection history"), cfg!(windows), "{said}");
        assert_eq!(said.contains("allow it there and reinstall MyOrbiter by running its installer again"), cfg!(windows), "{said}");
    }

    #[test]
    fn only_tennoscope_names_may_start() {
        for ok in ["/opt/tennoscope", "/x/TennoScope", "/x/tennoscope.exe", "/x/TennoScope.exe", "/x/TennoScope_0.14.0_amd64.AppImage", "/x/tennoscope.appimage"] {
            assert!(program_allowed(Path::new(ok)), "{ok}");
        }
        for no in ["/bin/sh", "/x/tennoscope.sh", "/x/tennoscope-evil", "/x/not-tennoscope", "/x/TennoScope.AppImage.sh", "/x/", "tennoscope/.."] {
            assert!(!program_allowed(Path::new(no)), "{no}");
        }
        assert!(check_custom("tennoscope").is_err(), "a relative path isn't taken");
        let missing = missing_program("names");
        assert_eq!(check_custom(&missing), Err(format!("{missing}: there's no such file")), "nor a missing file");
    }

    #[test]
    fn the_chosen_program_is_kept_and_read_back_only_if_it_s_still_a_tennoscope() {
        let dir = std::env::temp_dir().join(format!("myorbiter-custom-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let ts = dir.join(PROCESS);
        fs::write(&ts, b"").unwrap();
        let file = dir.join("tennoscope-program");
        // No file yet: found by MyOrbiter, whatever the page's settings say.
        let c = Companion::default();
        c.load_custom(file.clone());
        assert_eq!(c.status().custom, None);
        // Chosen (in the dialog): kept, and read back at the next start.
        c.set_custom(Some(&ts.display().to_string())).unwrap();
        let c = Companion::default();
        c.load_custom(file.clone());
        assert_eq!(c.status().custom, Some(ts.display().to_string()));
        // Something else is refused and changes nothing.
        assert!(c.set_custom(Some("/bin/sh")).is_err());
        assert_eq!(c.status().custom, Some(ts.display().to_string()));
        c.set_custom(None).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "");
        // A file holding something else (written by anything but the dialog) isn't started.
        fs::write(&file, "/bin/sh").unwrap();
        let c = Companion::default();
        c.load_custom(file.clone());
        assert_eq!(c.status().custom, None);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn appimage_paths_stay_with_myorbiter() {
        // The variables are read from this process, so set them here (tests in this module don't
        // read them otherwise).
        let _env = crate::TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
        std::env::set_var("APPDIR", "/tmp/.mount_myorbiterX");
        std::env::set_var("APPIMAGE", "/home/me/myorbiter.AppImage");
        std::env::set_var("MYORBITER_TEST_DIRS", "/tmp/.mount_myorbiterX/usr/share:/usr/share:/usr/local/share");
        std::env::set_var("MYORBITER_TEST_ONLY", "/tmp/.mount_myorbiterX/usr/lib/gio");
        // The GTK hook's own: its theme, and its data folders before the session's.
        let session = (std::env::var_os("GTK_DATA_PREFIX"), std::env::var_os("GTK_THEME"), std::env::var_os("XDG_DATA_DIRS"));
        std::env::set_var("GTK_DATA_PREFIX", "/tmp/.mount_myorbiterX");
        std::env::set_var("GTK_THEME", "Adwaita:dark");
        std::env::set_var("XDG_DATA_DIRS", "/tmp/.mount_myorbiterX/usr/share:/usr/share:/usr/local/share:/usr/share");
        let cmd = launch(Path::new("/bin/true"), true);
        // A session without XDG_DATA_DIRS: unset again, so the spec's default applies.
        std::env::set_var("XDG_DATA_DIRS", "/tmp/.mount_myorbiterX/usr/share:/usr/share:");
        let cmd2 = launch(Path::new("/bin/true"), true);
        for (k, v) in [("GTK_DATA_PREFIX", session.0), ("GTK_THEME", session.1), ("XDG_DATA_DIRS", session.2)] {
            match v {
                Some(v) => std::env::set_var(k, v),
                None => std::env::remove_var(k),
            }
        }
        std::env::remove_var("APPDIR");
        std::env::remove_var("APPIMAGE");
        std::env::remove_var("MYORBITER_TEST_DIRS");
        std::env::remove_var("MYORBITER_TEST_ONLY");
        let envs: std::collections::HashMap<_, _> = cmd.get_envs().map(|(k, v)| (k.to_string_lossy().into_owned(), v.map(|v| v.to_string_lossy().into_owned()))).collect();
        assert_eq!(envs.get("GTK_THEME"), Some(&None), "the system's theme, not the AppImage's");
        assert_eq!(envs.get("GTK_DATA_PREFIX"), Some(&None));
        assert_eq!(envs.get("XDG_DATA_DIRS"), Some(&Some("/usr/local/share:/usr/share".into())), "the session's own");
        assert_eq!(cmd2.get_envs().find(|(k, _)| *k == "XDG_DATA_DIRS").map(|(_, v)| v.is_none()), Some(true));
        assert_eq!(envs.get("APPDIR"), Some(&None), "removed");
        assert_eq!(envs.get("APPIMAGE"), Some(&None));
        assert_eq!(envs.get("MYORBITER_TEST_DIRS"), Some(&Some("/usr/share:/usr/local/share".into())));
        assert_eq!(envs.get("MYORBITER_TEST_ONLY"), Some(&None));
        assert_eq!(envs.get("ORBITER_BUNDLED"), Some(&Some("1".into())));
    }

    /// Writes a shell script that the code under test will run, and makes it startable at once.
    /// Another test's `fork` can hold the script's write handle until its own `exec` (the handle is
    /// inherited, then closed there), and starting the script meanwhile fails with ETXTBSY ("Text
    /// file busy"). That can't happen again once the handle is closed and those children have
    /// exec'd, so this waits for exactly that: it starts the script with `MYORBITER_TEST_PROBE` set,
    /// which makes it exit before doing anything, until the start no longer fails with ETXTBSY.
    /// Everything after this call starts the script as it is, without a retry.
    #[cfg(target_os = "linux")]
    fn write_script(program: &Path, body: &str) {
        use std::os::unix::fs::PermissionsExt;
        const ETXTBSY: i32 = 26;
        fs::write(program, format!("#!/bin/sh\nif [ -n \"$MYORBITER_TEST_PROBE\" ]; then exit 0; fi\n{body}\n")).unwrap();
        fs::set_permissions(program, fs::Permissions::from_mode(0o755)).unwrap();
        let until = Instant::now() + Duration::from_secs(10);
        loop {
            match Command::new(program).env("MYORBITER_TEST_PROBE", "1").status() {
                Err(e) if e.raw_os_error() == Some(ETXTBSY) && Instant::now() < until => std::thread::sleep(Duration::from_millis(1)),
                r => {
                    r.unwrap();
                    return;
                }
            }
        }
    }

    /// A stand-in TennoScope for the tests below, in a folder of its own: a shell script named as
    /// TennoScope that notes its arguments and then runs `body`.
    #[cfg(target_os = "linux")]
    fn stand_in(tag: &str, body: &str) -> (PathBuf, PathBuf, PathBuf) {
        let dir = std::env::temp_dir().join(format!("myorbiter-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let marker = dir.join("starts");
        let program = dir.join(PROCESS);
        write_script(&program, &format!("echo \"start $@\" >> '{}'\n{body}", marker.display()));
        (dir, program, marker)
    }

    /// A process of the test's own that outlives a SIGTERM (it ignores it), for `bounded` seconds
    /// at most; the test kills it by the pid it got.
    #[cfg(target_os = "linux")]
    fn stubborn(bounded: u32) -> (std::process::Child, Proc) {
        let child = Command::new("sh").args(["-c", &format!("trap '' TERM; exec sleep {bounded}")]).spawn().unwrap();
        // The shell has set the trap once it is `sleep`.
        let until = Instant::now() + Duration::from_secs(5);
        while fs::read_to_string(format!("/proc/{}/comm", child.id())).map_or(true, |c| c.trim() != "sleep") && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(10));
        }
        let p = proc_of(child.id()).unwrap();
        (child, p)
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_program_that_can_not_be_started_says_why_after_giving_up() {
        use std::os::unix::fs::PermissionsExt;
        let _env = crate::TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
        let (dir, program, _) = stand_in("blocked", "exit 0");
        let c = Companion::default();
        lock(&c.relaunch).first = Duration::from_millis(10);
        c.set_custom(Some(&program.display().to_string())).unwrap();
        // Blocked as an antivirus or a wrong permission would: the file is there, it won't run.
        fs::set_permissions(&program, fs::Permissions::from_mode(0o644)).unwrap();
        let mut checks = 0;
        while !c.status().restart.gave_up && checks < 200 {
            let _ = c.start(false);
            std::thread::sleep(Duration::from_millis(15));
            checks += 1;
        }
        let restart = c.status().restart;
        assert!(restart.gave_up);
        let why = restart.start_error.expect("the cause is kept");
        assert!(why.starts_with(&format!("Couldn't start {}: ", program.display())) && why.contains("os error 13"), "{why}");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_slow_hand_off_beside_another_tennoscope_is_not_taken_for_one() {
        assert!(kept_after_hand_off(50, &[]), "nothing else runs: it is TennoScope now");
        assert!(kept_after_hand_off(50, &[50]), "it is the only one, under TennoScope's name");
        assert!(!kept_after_hand_off(50, &[40]), "the player's own runs: still handing over");
        assert!(!kept_after_hand_off(50, &[40, 50]));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_request_reaches_the_one_just_started_and_says_why_without_a_program() {
        let _env = crate::TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
        let (dir, program, marker) = stand_in("ask", "exit 0");
        let c = Companion::default();
        assert_eq!(c.ask("--sync"), Err("TennoScope isn't running.".into()));
        // One MyOrbiter just started, not yet under TennoScope's name (an AppImage mounting).
        let (mut child, p) = stubborn(20);
        *lock(&c.started) = Some(p);
        c.set_custom(Some(&program.display().to_string())).unwrap();
        c.ask("--sync").unwrap();
        let until = Instant::now() + Duration::from_secs(5);
        while !fs::read_to_string(&marker).is_ok_and(|t| t.contains("start --sync")) && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(fs::read_to_string(&marker).unwrap().trim(), "start --sync");
        // No program to pass it on with (the chosen one gone, so nothing else is looked for), and the
        // copy inside MyOrbiter gone: said as that.
        *lock(&c.custom) = Some("/definitely/not/here/tennoscope".into());
        let expected = dir.join("tennoscope-bundled").join(PROCESS);
        fs::create_dir_all(expected.parent().unwrap()).unwrap();
        c.set_bundled(Some(expected.clone()));
        let said = c.ask("--sync").unwrap_err();
        assert_eq!(said, ask_without_program(Some(&expected)));
        assert!(said.contains("TennoScope is running") && said.contains(expected.to_str().unwrap()) && said.contains("Settings, TennoScope, Program"), "{said}");
        assert!(!ask_without_program(None).contains("missing"));
        *lock(&c.started) = None;
        child.kill().unwrap();
        child.wait().unwrap();
        fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn open_its_window_with_none_running_starts_one_myorbiter_keeps() {
        let _env = crate::TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
        let (dir, program, marker) = stand_in("show", "exec sleep 20");
        let c = Companion::default();
        c.set_custom(Some(&program.display().to_string())).unwrap();
        c.show().unwrap();
        let until = Instant::now() + Duration::from_secs(5);
        while !marker.exists() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(10));
        }
        let status = c.status();
        assert!(status.running && status.started_by_myorbiter, "noted as MyOrbiter's, so it closes with MyOrbiter");
        assert_eq!(fs::read_to_string(&marker).unwrap().trim(), "start", "with its window: no --background");
        c.stop();
        assert!(!c.status().running);
        fs::remove_dir_all(&dir).unwrap();
    }

    /// Waits until `stop` (on another thread) has begun: it raises `stopping` holding the start lock.
    fn until_stopping(c: &Companion) {
        let until = Instant::now() + Duration::from_secs(5);
        while !c.stopping.load(Ordering::SeqCst) && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(1));
        }
        assert!(c.stopping.load(Ordering::SeqCst), "stop began");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_start_during_stop_waits_for_it_then_starts_one_noted() {
        let _env = crate::TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
        let (dir, program, marker) = stand_in("stop-start", "exec sleep 20");
        let c = Arc::new(Companion::default());
        c.set_custom(Some(&program.display().to_string())).unwrap();
        // The TennoScope being stopped takes its time to go (it ignores SIGTERM until killed below).
        let (mut old, p) = stubborn(20);
        *lock(&c.started) = Some(p);
        let stopping = {
            let c = Arc::clone(&c);
            std::thread::spawn(move || c.stop())
        };
        until_stopping(&c);
        // Start pressed while stop waits: no TennoScope is running by name (none in tests) and the
        // slot is empty, so only the lock holds it back.
        let starting = {
            let c = Arc::clone(&c);
            std::thread::spawn(move || c.start(true).map(|s| s.started_by_myorbiter))
        };
        std::thread::sleep(Duration::from_millis(500));
        assert!(!starting.is_finished() && !marker.exists(), "nothing starts during stop's wait");
        // The old one goes: stop finishes, and only then the start runs, noting the new one.
        old.kill().unwrap();
        old.wait().unwrap();
        stopping.join().unwrap();
        assert_eq!(starting.join().unwrap(), Ok(true), "started after stop, and noted as MyOrbiter's");
        // The stand-in writes its marker a moment after it is spawned.
        let until = Instant::now() + Duration::from_secs(5);
        while !marker.exists() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(marker.exists());
        let new = lock(&c.started).expect("noted");
        assert_ne!(new, p);
        assert!(!c.stopping.load(Ordering::SeqCst), "stop is over");
        c.stop();
        fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_request_during_stop_is_refused_and_one_that_will_not_stop_stays_noted_without_a_second_wait() {
        let _env = crate::TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
        let (dir, program, marker) = stand_in("stop-ask", "exit 0");
        let c = Arc::new(Companion::default());
        c.set_custom(Some(&program.display().to_string())).unwrap();
        let (mut old, p) = stubborn(30);
        *lock(&c.started) = Some(p);
        let stopping = {
            let c = Arc::clone(&c);
            std::thread::spawn(move || c.stop())
        };
        until_stopping(&c);
        // An automatic Sync while stop waits: refused in plain words, nothing started to pass it on.
        assert_eq!(c.ask("--sync"), Err(STOPPING.into()));
        assert!(!marker.exists());
        stopping.join().unwrap();
        assert_eq!(*lock(&c.started), Some(p), "still running after the wait: kept, to be closed later");
        assert!(!c.stopping.load(Ordering::SeqCst), "lowered when stop returns, whatever the outcome");
        // Not a closing for good: MyOrbiter may stay open (an update's installer that didn't run).
        c.ask("--sync").unwrap();
        // Asked again, it isn't waited for again.
        let t = Instant::now();
        c.stop();
        assert!(t.elapsed() < Duration::from_secs(1), "{:?}", t.elapsed());
        assert_eq!(*lock(&c.started), Some(p));
        *lock(&c.started) = None;
        old.kill().unwrap();
        old.wait().unwrap();
        fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_hand_off_is_not_kept_while_stop_is_under_way() {
        let _env = crate::TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
        let c = Companion::default();
        // A hand-off that became TennoScope (nothing else runs, in tests) while a stop is under way.
        c.stopping.store(true, Ordering::SeqCst);
        let child = Command::new("sleep").arg("20").spawn().unwrap();
        let pid = child.id();
        c.watch_hand_off(child, true);
        std::thread::sleep(HAND_OFF + Duration::from_millis(600));
        assert_eq!(*lock(&c.started), None, "not kept during stop");
        // Stop over: kept, as the copy inside MyOrbiter it was started as.
        c.stopping.store(false, Ordering::SeqCst);
        let until = Instant::now() + Duration::from_secs(5);
        while lock(&c.started).is_none() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(lock(&c.started).map(|p| p.pid), Some(pid));
        assert!(c.status().started_bundled);
        c.stop();
        assert_eq!(*lock(&c.started), None, "sleep ends on SIGTERM");
    }

    /// Starts a freshly copied program. Another test's `fork` can hold the copy's write handle until
    /// its own `exec` (the handle is inherited, then closed there), and starting the copy meanwhile
    /// fails with ETXTBSY ("Text file busy"): that ends in microseconds, so the start is tried again.
    #[cfg(target_os = "linux")]
    fn spawn_copy(cmd: &mut Command) -> std::process::Child {
        const ETXTBSY: i32 = 26;
        let until = Instant::now() + Duration::from_secs(10);
        loop {
            match cmd.spawn() {
                Err(e) if e.raw_os_error() == Some(ETXTBSY) && Instant::now() < until => std::thread::sleep(Duration::from_millis(5)),
                r => return r.unwrap(),
            }
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn only_a_process_named_tennoscope_is_taken_over_from_a_pid_file() {
        // Both processes are copies of the system's `sleep`, found on PATH (`/usr/bin/sleep` or
        // `/bin/sleep`), in a temp folder of the test's own.
        let sleep = ["/usr/bin/sleep", "/bin/sleep"].into_iter().map(Path::new).find(|p| p.is_file()).expect("a sleep program");
        let dir = std::env::temp_dir().join(format!("myorbiter-adopt-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let plain = dir.join("sleep");
        fs::copy(sleep, &plain).unwrap();
        // Some other process with the noted pid and start time (a pid file that outlived a reboot).
        let mut other = spawn_copy(Command::new(&plain).arg("20"));
        let p = proc_of(other.id()).unwrap();
        assert!(alive(p) && !adoptable(p));
        // A process named tennoscope: the same copy under that name.
        let named = dir.join("tennoscope");
        fs::copy(sleep, &named).unwrap();
        // Named `sleep` to itself (a multi-call coreutils goes by it), `tennoscope` to the system.
        let mut ts = spawn_copy(std::os::unix::process::CommandExt::arg0(&mut Command::new(&named), "sleep").arg("20"));
        let q = proc_of(ts.id()).unwrap();
        assert!(adoptable(q));
        assert!(!adoptable(Proc { pid: q.pid, start: q.start + 1 }), "another start time: a reused pid");
        for c in [&mut other, &mut ts] {
            c.kill().unwrap();
            c.wait().unwrap();
        }
        fs::remove_dir_all(&dir).unwrap();
        // Whether it was the copy inside MyOrbiter is kept in the file; an older file doesn't say.
        assert!(pid_file_bundled("42 22 1") && !pid_file_bundled("42 22 0") && !pid_file_bundled("42 22"));
    }

    #[test]
    fn a_chosen_program_dropped_as_myorbiter_opens_is_said_so() {
        let dir = std::env::temp_dir().join(format!("myorbiter-dropped-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("tennoscope-program");
        let gone = dir.join(PROCESS);
        fs::write(&file, gone.display().to_string()).unwrap();
        let c = Companion::default();
        c.load_custom(file.clone());
        let status = c.status();
        assert_eq!(status.custom, None, "found by MyOrbiter meanwhile");
        let why = status.custom_dropped.expect("said");
        assert!(why.contains(gone.to_str().unwrap()) && why.contains("no such file"), "{why}");
        // An empty file is no choice: nothing to say.
        fs::write(&file, "").unwrap();
        let c2 = Companion::default();
        c2.load_custom(file.clone());
        assert_eq!(c2.status().custom_dropped, None);
        // A choice (or Find it) clears it.
        c.set_custom(None).unwrap();
        assert_eq!(c.status().custom_dropped, None);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_chosen_program_that_went_away_is_said_so() {
        let dir = std::env::temp_dir().join(format!("myorbiter-chosen-gone-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let ts = dir.join(PROCESS);
        fs::write(&ts, b"").unwrap();
        let c = Companion::default();
        c.set_custom(Some(&ts.display().to_string())).unwrap();
        assert!(c.status().binary.is_some());
        fs::remove_file(&ts).unwrap();
        let status = c.status();
        assert_eq!((status.binary, status.custom.as_deref()), (None, Some(ts.to_str().unwrap())), "the page says it missing from these");
        let said = c.not_found();
        assert!(said.starts_with("The TennoScope chosen in Settings can't be started") && said.contains(ts.to_str().unwrap()) && said.contains("Find it"), "{said}");
        assert_eq!(c.start(false).unwrap_err(), said);
        fs::remove_dir_all(&dir).unwrap();
    }
}
