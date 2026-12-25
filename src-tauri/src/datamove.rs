//! The app's folders under its new bundle identifier. Until the rename to MyOrbiter the identifier
//! was `dev.orbiter.app`, and Tauri names the settings, data, cache and log folders after it
//! (Linux: `~/.config/<id>`, `~/.local/share/<id>`, `~/.cache/<id>`; Windows: `%APPDATA%\<id>` and
//! `%LOCALAPPDATA%\<id>`). With a new identifier those folders start out empty, so on start, before
//! Tauri or anything else opens them, each old folder is copied to its new place once.
//!
//! The old folders are only ever read: never moved, changed or removed. A folder is copied under a
//! temporary name beside its new place, a marker file (`MARKER`) is put in it, and it is renamed
//! into place only when complete. The marker is what says the folder is settled, not whether it
//! holds anything: a copy that fails (a file held open by an old copy of the app, say) leaves the
//! new folder without one, the start goes on and writes its defaults there, and the next start
//! looks again. A new folder written at or after the old folder's last change (any file, folder or
//! link in either, by its modification time) holds the newer settings and data, so it is left as it
//! is and nothing is copied; the marker then goes into it, so that is final: no later change to the
//! old folder sets it aside (where the marker can't be written, or a time in the folder in use
//! couldn't be read, the next start decides again).
//! An old folder that is, by its real path, the new folder itself, or lies inside it or holds it or
//! its place (its parent's real path and its name, whatever is there: a link made by hand, say),
//! is never copied: both are left as they are, unmarked.
//! Only one older than that last change (the old version run again since)
//! is set aside for the copy: kept beside it, renamed (`<id>.before-copy-<n>`), never removed.
//! Where there is no old folder the marker is written too, so an old folder that turns up
//! later (an older version run after this one) isn't copied over what this one wrote.
//!
//! This runs before the single-instance check hands a second start over to the running app, so two
//! lock files beside the config folder keep starts apart: `<id>.copy.lock`, held while a start
//! copies (a second start waits for it), and `<id>.lock`, held for as long as the app runs. A start
//! that finds the app running copies nothing, so it never sets aside a folder in use.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Duration;

/// The bundle identifier before the rename.
pub const OLD_ID: &str = "dev.orbiter.app";
/// The bundle identifier now: the same as `identifier` in tauri.conf.json (a test checks it).
pub const ID: &str = "dev.myorbiter.app";
/// The file in a new folder that says its copy is settled: copied, nothing to copy, or left in use
/// for good. Whether it is there is what settles a folder; only `marker_says_left` reads what it
/// says.
pub const MARKER: &str = ".copied-from-dev.orbiter.app";
const MARKER_TEXT: &str = "MyOrbiter copied this folder from dev.orbiter.app, its folder before the rename, or found nothing to copy.\nWhile this file is here it doesn't copy again. The old folder was left as it was.\n";
/// The marker's text in a folder in use that was left as it was. Its first line, `LEFT_LINE`, is
/// what `marker_says_left` reads: keep it as it is.
const MARKER_LEFT_TEXT: &str = "left-in-use\nMyOrbiter didn't copy dev.orbiter.app, its folder before the rename, into this folder: this one was already in use, written at or after the old one's last change, so it was left as it was.\nWhile this file is here it doesn't compare or copy again, whatever later changes in the old folder. The old folder was left as it was: copy from it by hand if you want what it holds.\n";

/// What happened to one folder.
#[derive(Debug, PartialEq, Eq)]
pub enum Moved {
    /// Copied from the old folder.
    Copied,
    /// Copied from the old folder, after an earlier start whose copy failed had written to the new
    /// one: what it wrote is kept under this name.
    CopiedSettingAside(PathBuf),
    /// Nothing to do: already settled, or no old folder.
    Skipped,
    /// Nothing copied: the new folder, unmarked, was written at or after the old folder's last
    /// change, so the copy would put older settings and data in place of newer ones. The new folder
    /// is left as it is. Also when, by their real paths, the old folder is the new one, or one holds
    /// the other or the new one's place, or a real path couldn't be read: nothing is compared,
    /// copied or marked then. From a start (`start_pair_noting`): not marked (where the folders
    /// lie, or a time in it couldn't be read, it is a link, or the marker couldn't be written), so
    /// the next start looks again.
    LeftInUse,
    /// As `LeftInUse`, and the marker is in the folder in use now, so the decision is final: later
    /// starts skip it, whatever later changes in the old folder.
    LeftInUseForGood,
    /// As `LeftInUse` from the start's last attempt, after an earlier attempt had set the new folder
    /// aside and couldn't put it back: what it held is kept under this name, its credentials taken
    /// out. Never marked: the next start looks again.
    LeftAfterSettingAside(PathBuf),
}

/// What the start's copy did, for the log once it is open: (old folder, new folder, outcome, and
/// for a pair left because of where the folders lie, why).
static OUTCOME: OnceLock<Vec<(PathBuf, PathBuf, Result<Moved, String>, Option<Overlap>)>> = OnceLock::new();

/// The running lock, kept open (and so locked) until the app exits.
static RUNNING: OnceLock<fs::File> = OnceLock::new();

/// The outcome of trying a lock without waiting.
#[derive(Debug)]
pub enum Lock {
    /// Taken: kept for as long as the file stays open.
    Held(fs::File),
    /// Another process holds it.
    Busy,
    /// The lock file can't be made or locked.
    Unavailable,
}

fn open_lock(path: &Path) -> io::Result<fs::File> {
    fs::OpenOptions::new().create(true).truncate(false).write(true).open(path)
}

/// Takes the lock at `path`, without waiting.
pub fn lock(path: &Path) -> Lock {
    let Ok(file) = open_lock(path) else { return Lock::Unavailable };
    match file.try_lock() {
        Ok(()) => Lock::Held(file),
        Err(fs::TryLockError::WouldBlock) => Lock::Busy,
        Err(fs::TryLockError::Error(_)) => Lock::Unavailable,
    }
}

/// Takes the lock at `path`, waiting up to `limit` while another process holds it; None if it
/// can't be made or is still held then (a start stopped mid-copy mustn't hold up every later one).
pub fn lock_waiting(path: &Path, limit: Duration) -> Option<fs::File> {
    let file = open_lock(path).ok()?;
    let started = std::time::Instant::now();
    loop {
        match file.try_lock() {
            Ok(()) => return Some(file),
            Err(fs::TryLockError::WouldBlock) if started.elapsed() < limit => std::thread::sleep(Duration::from_millis(100)),
            Err(_) => return None,
        }
    }
}

/// What this start may do to the new folders.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum May {
    /// Copy, and set aside an unmarked folder: no other MyOrbiter is running or copying.
    SetAside,
    /// Copy into a missing or empty folder only: the locks can't be made, so another start might be
    /// using a folder.
    CopyOnly,
    /// Nothing: another MyOrbiter is running.
    Nothing,
}

/// Decides from the two locks. `wait` is for an app that restarts (an update): the old process lets
/// go of the running lock only as it ends, so a start with folders still to copy gives it a moment.
pub fn decide(copying: bool, running: &Path, wait: bool) -> (May, Option<fs::File>) {
    let mut tries = if wait { 30 } else { 0 };
    loop {
        match lock(running) {
            Lock::Held(file) => return (if copying { May::SetAside } else { May::CopyOnly }, Some(file)),
            Lock::Busy if tries > 0 => {
                tries -= 1;
                std::thread::sleep(Duration::from_millis(100));
            }
            Lock::Busy => return (May::Nothing, None),
            Lock::Unavailable => return (May::CopyOnly, None),
        }
    }
}

/// Copies each old folder to its new place where that isn't settled yet. Called first thing in
/// `run`, before Tauri starts. A failed copy is tried twice more, half a second apart (a file
/// another program holds for a moment), and otherwise again on the next start; so is a real path
/// that can't be read.
pub fn run() {
    let bases = bases();
    let Some(first) = bases.first() else { return };
    let pairs = pairs(&bases);
    // Waits while another start copies, so what it copied is settled before this one looks. Past
    // the minute, the other start holds the running lock, so this one does nothing.
    let (copy_path, running_path) = lock_paths(first);
    let copying = lock_waiting(&copy_path, Duration::from_secs(60));
    let unsettled = pairs.iter().any(|(_, new)| fs::symlink_metadata(new.join(MARKER)).is_err());
    let (may, running) = decide(copying.is_some(), &running_path, unsettled);
    if let Some(file) = running {
        let _ = RUNNING.set(file);
    }
    if may == May::Nothing {
        // A second start hands over to the running app and ends soon. But an app restarting after
        // an update can still be ending: this one is then the app, and takes the running lock as
        // soon as it is free, so a later start doesn't take it for gone.
        std::thread::spawn(move || {
            if let Some(file) = lock_waiting(&running_path, Duration::MAX) {
                let _ = RUNNING.set(file);
            }
        });
        return;
    }
    let outcome = pairs
        .into_iter()
        .map(|(old, new)| {
            let mut overlap = None;
            let r = start_pair_noting(&old, &new, may, &mut overlap);
            (old, new, r.map_err(|e| e.to_string()), overlap)
        })
        .collect();
    let _ = OUTCOME.set(outcome);
    drop(copying);
}

/// What one start does to one pair of folders, for the tests (`run` notes why a pair was left).
#[cfg(test)]
fn start_pair(old: &Path, new: &Path, may: May) -> io::Result<Moved> {
    start_pair_noting(old, new, may, &mut None)
}

/// How long a start waits before it looks at a pair of folders again, after a copy that failed or
/// a real path that couldn't be read (twice at most, `start_pair_pausing`).
const LOOK_PAUSE: Duration = Duration::from_millis(500);

/// What one start does to one pair of folders, once `run` has decided what it may do (`SetAside`
/// or `CopyOnly`). `overlap` is set when the pair is left because of where the folders lie.
fn start_pair_noting(old: &Path, new: &Path, may: May, overlap: &mut Option<Overlap>) -> io::Result<Moved> {
    start_pair_pausing(old, new, may, overlap, &mut || std::thread::sleep(LOOK_PAUSE))
}

/// `start_pair_noting` with the pause between two looks taken from `pause`, which the tests replace
/// so that nothing waits on a clock.
fn start_pair_pausing(old: &Path, new: &Path, may: May, overlap: &mut Option<Overlap>, pause: &mut dyn FnMut()) -> io::Result<Moved> {
    // What an earlier start left beside the new folder is cleared only where it can't be part of the
    // old folder. Where the old folder holds the new one's place, those leftovers lie inside it:
    // nothing is cleared. Where a real path can't be read, they are cleared only beside an old folder
    // that is a real one or isn't there, which needs no real path; beside a link they are left. That
    // is decided by this first look alone: a later look in the same start may read the real paths
    // and copy, and what is left then waits for the next start.
    let clear = may == May::SetAside
        && match self::overlap(old, new) {
            None => true,
            Some(Overlap::Same) => false,
            Some(Overlap::Unknown) => beside_a_plain_old(old, new),
        };
    if clear {
        clear_partials(old, new);
    }
    let set_aside = may == May::SetAside;
    let mut aside = None;
    let mut r = copy_once(old, new, set_aside, &mut aside, overlap);
    for _ in 0..2 {
        // A real path that can't be read is looked at again as a failed copy is: a passing error
        // mustn't leave the first start without its copy. Still unreadable after the third look,
        // the pair is left as it is.
        if r.is_ok() && *overlap != Some(Overlap::Unknown) {
            break;
        }
        pause();
        r = copy_once(old, new, set_aside, &mut aside, overlap);
    }
    match settle(r, aside) {
        // Left in use: recorded with the marker, so no later change to the old folder can set the
        // folder in use aside, and later starts don't walk either folder again. Without it the
        // next start decides again. Only when every time in both folders was read and the folder
        // in use is the newer: one left because a time in it couldn't be read is decided again.
        // Never for a pair left because of where the folders lie, nor without both locks.
        Ok(Moved::LeftInUse) if overlap.is_none() && may == May::SetAside && in_use_is_newer(old, new) && mark_left(old, new).is_ok() => Ok(Moved::LeftInUseForGood),
        r => r,
    }
}

/// Why a pair was left without comparing times: where the two folders lie.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Overlap {
    /// By their real paths, the old folder is the new one, or one holds the other, or the old
    /// folder holds the new one's place (its parent's real path and its name, whatever is there).
    Same,
    /// A real path couldn't be read (other than not being there) at the start's last look, of up
    /// to three, so whether they overlap isn't known.
    Unknown,
}

/// Where `old` and `new` lie by their real paths: None when they are apart, or the old folder isn't
/// there. The new folder counts by its real path and also by its place, its parent's real path
/// joined with its name, there or not: the temporary copy, the folder set aside and the renames all
/// go beside the new folder's own path, so a new folder that is a link elsewhere still overlaps an
/// old folder that holds its place. A missing new folder, or one beside an unrelated old folder, is
/// copied into as before (unless a real path, the parent's included, can't be read).
fn overlap(old: &Path, new: &Path) -> Option<Overlap> {
    let real = |p: &Path| match fs::canonicalize(p) {
        Ok(r) => Ok(Some(r)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(()),
    };
    let place = match (new.parent(), new.file_name()) {
        (Some(parent), Some(name)) => fs::canonicalize(parent).map(|p| p.join(name)).map_err(|_| ()),
        _ => Err(()),
    };
    match (real(old), real(new), place) {
        (Ok(Some(o)), Ok(n), Ok(p)) => {
            let together = |n: &Path| o.starts_with(n) || n.starts_with(&o);
            (together(&p) || n.as_deref().is_some_and(together)).then_some(Overlap::Same)
        }
        (Ok(None), Ok(_), Ok(_)) => None,
        _ => Some(Overlap::Unknown),
    }
}

/// The first line of `MARKER_LEFT_TEXT` (a test checks it): what says a folder was left in use,
/// not copied.
const LEFT_LINE: &str = "left-in-use";

/// Whether the marker in `dir` says the folder was left in use rather than copied, by its first
/// line (read only that far). False when there is no marker, it can't be read, it is empty (a
/// start stopped while writing it) or it says anything else, the copy's marker included.
#[cfg_attr(not(test), allow(dead_code))]
pub fn marker_says_left(dir: &Path) -> bool {
    use std::io::Read;
    let mut start = Vec::new();
    let read = fs::File::open(dir.join(MARKER)).and_then(|f| f.take(LEFT_LINE.len() as u64 + 2).read_to_end(&mut start));
    if read.is_err() {
        return false;
    }
    let line = start.split(|&b| b == b'\n').next().unwrap_or_default();
    line.strip_suffix(b"\r").unwrap_or(line) == LEFT_LINE.as_bytes()
}

/// Whether the folder in use was written at or after the old folder's last change, by times that
/// could all be read in both; false when any can't.
fn in_use_is_newer(old: &Path, new: &Path) -> bool {
    matches!((newest(old), newest(new)), (Ok(source), Ok(in_use)) if in_use >= source)
}

/// Puts the marker in a folder in use that `copy_once` left as it was, changing nothing already
/// there: written under a new temporary name in the folder, then renamed to the marker's name,
/// which isn't taken (`copy_once` found no marker, and both locks are held). Only in a real folder
/// that isn't the old one or inside it: a new folder that is a link (to the old folder, say) is left
/// unmarked, so nothing is ever written where the old folder is.
fn mark_left(old: &Path, new: &Path) -> io::Result<()> {
    use std::io::Write;
    if !fs::symlink_metadata(new)?.is_dir() {
        return Err(io::Error::other("the new folder isn't a real folder"));
    }
    let (old_real, new_real) = (fs::canonicalize(old)?, fs::canonicalize(new)?);
    if new_real.starts_with(&old_real) || old_real.starts_with(&new_real) {
        return Err(io::Error::other("the new folder is the old one, or one holds the other"));
    }
    let marker = new.join(MARKER);
    let temp = new.join(format!("{MARKER}.{}.tmp", std::process::id()));
    // A name already taken is left as it is, and nothing is written.
    let mut file = fs::OpenOptions::new().write(true).create_new(true).open(&temp)?;
    let written = file.write_all(MARKER_LEFT_TEXT.as_bytes());
    drop(file);
    let result = written.and_then(|()| match fs::symlink_metadata(&marker) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => fs::rename(&temp, &marker),
        _ => Err(io::Error::other("the marker turned up meanwhile")),
    });
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

/// The two lock files, beside the first base folder (the config folder): `<id>.copy.lock` and
/// `<id>.lock`. Never inside an old or a new folder.
fn lock_paths(first: &Path) -> (PathBuf, PathBuf) {
    (first.join(format!("{ID}.copy.lock")), first.join(format!("{ID}.lock")))
}

/// The outcome of one folder's attempts, naming a folder an attempt set aside (even one whose
/// putting back failed, so a later attempt found the new place empty).
fn settle(r: io::Result<Moved>, aside: Option<PathBuf>) -> io::Result<Moved> {
    match (r, aside) {
        (Ok(Moved::Copied), Some(aside)) => Ok(Moved::CopiedSettingAside(aside)),
        (Ok(Moved::LeftInUse), Some(aside)) => Ok(Moved::LeftAfterSettingAside(aside)),
        (Err(e), Some(aside)) => Err(io::Error::new(e.kind(), format!("{e} (what the new folder held is in {})", aside.display()))),
        (r, _) => r,
    }
}

/// Removes the temporary copies (`<new>.partial-<pid>`) a start that was stopped mid-copy left
/// beside `new`, and takes the credentials out of every `<new>.before-copy-<n>`: a start stopped
/// between setting `new` aside and putting the copy in its place left one holding them. Real folders
/// only, as a start leaves them: a link under such a name is left alone. Never one the old folder may
/// be part of (an old folder made by hand as a link to a leftover, say): see `beside_a_plain_old`
/// and `apart_by_real_path`. Only called with both locks held, when no other start can be copying,
/// and only for a pair that lies apart (`overlap` is None) or whose real paths can't be read beside
/// a plain old folder or none.
pub fn clear_partials(old: &Path, new: &Path) {
    let (Some(parent), Some(name)) = (new.parent(), new.file_name()) else { return };
    let name = name.to_string_lossy();
    let partial = format!("{name}.partial-");
    let aside = format!("{name}.before-copy-");
    let plain = beside_a_plain_old(old, new);
    let Ok(entries) = fs::read_dir(parent) else { return };
    for entry in entries.flatten() {
        let entry_name = entry.file_name().to_string_lossy().into_owned();
        let (is_partial, is_aside) = (entry_name.starts_with(&partial), entry_name.starts_with(&aside));
        if !(is_partial || is_aside) || !entry.file_type().is_ok_and(|t| t.is_dir()) {
            continue;
        }
        if !plain && !apart_by_real_path(old, &entry.path()) {
            continue;
        }
        if is_partial {
            let _ = fs::remove_dir_all(entry.path());
        } else {
            strip_credentials(&entry.path());
        }
    }
}

/// Whether no real folder beside `new` can be part of the old folder, without reading a real path:
/// there is no old folder, or it is a real folder (not a link, nor a junction on Windows) in the
/// same parent, so the folders beside it are its siblings. False when that can't be read.
fn beside_a_plain_old(old: &Path, new: &Path) -> bool {
    match fs::symlink_metadata(old) {
        Ok(m) => m.is_dir() && old.parent() == new.parent(),
        Err(e) => e.kind() == io::ErrorKind::NotFound,
    }
}

/// Whether `old` and `leftover` are, by their real paths, two folders neither of which holds the
/// other. False when either can't be read, or isn't there.
fn apart_by_real_path(old: &Path, leftover: &Path) -> bool {
    match (fs::canonicalize(old), fs::canonicalize(leftover)) {
        (Ok(o), Ok(l)) => !o.starts_with(&l) && !l.starts_with(&o),
        _ => false,
    }
}

/// Writes what `run` did to the app's log: one line per folder copied, left as it is or failed,
/// none otherwise (a folder left for good is logged at that start only, then skipped).
pub fn log_outcome() {
    for (old, new, r, overlap) in OUTCOME.get().map(Vec::as_slice).unwrap_or(&[]) {
        if let Some((level, line)) = outcome_line(old, new, r, *overlap) {
            log::log!(target: "myorbiter::app", level, "{line}");
        }
    }
}

/// The log line for one pair's outcome, and how loud it is; None where nothing is said.
fn outcome_line(old: &Path, new: &Path, r: &Result<Moved, String>, overlap: Option<Overlap>) -> Option<(log::Level, String)> {
    Some(match r {
        Ok(Moved::LeftInUse) if overlap == Some(Overlap::Same) => (log::Level::Warn, format!("copied nothing from {} to {}: by their real paths they are the same folder, or one holds the other or the new folder's place (a link made by hand, say), so a copy would go onto the folder in use itself, or into the old folder; both are left as they are, nothing is set aside or marked, and the next start looks again", old.display(), new.display())),
        Ok(Moved::LeftInUse) if overlap == Some(Overlap::Unknown) => (log::Level::Warn, format!("copied nothing from {} to {}: the real path of one of them (or of the folder the new one goes in) couldn't be read at the last of up to three looks, half a second apart, so whether they are the same folder (or one holds the other) isn't known; both are left as they are, nothing is set aside or marked, and the next start decides again", old.display(), new.display())),
        Ok(Moved::Copied) => (log::Level::Info, format!("copied {} to {} (the folder before the rename stays as it was)", old.display(), new.display())),
        Ok(Moved::CopiedSettingAside(aside)) => (log::Level::Info, format!("copied {} to {} (the folder before the rename stays as it was); what a start after an earlier failed copy wrote there is kept in {}", old.display(), new.display(), aside.display())),
        Ok(Moved::Skipped) => return None,
        Ok(Moved::LeftInUse) => (log::Level::Warn, format!("copied nothing from {} to {}: the new folder was written at or after the last change to the old one (or its times can't all be read), so it is left as it is and the old one isn't copied over it (both folders stay as they were); it isn't marked as final (a time in it can't be read, it is a link, or {MARKER} can't be written there), so the next start decides again", old.display(), new.display())),
        Ok(Moved::LeftInUseForGood) => (log::Level::Warn, format!("copied nothing from {} to {}: the new folder was written at or after the last change to the old one, so it is left as it is and the old one isn't copied over it (both folders stay as they were); this is final now ({MARKER} is in the new folder), and later starts don't compare or copy again, whatever changes in the old folder: copy from it by hand if you want what it holds", old.display(), new.display())),
        Ok(Moved::LeftAfterSettingAside(aside)) => {
            let why = match overlap {
                Some(Overlap::Same) => "by their real paths they are the same folder, or one holds the other or the new folder's place (a link made by hand, say)",
                Some(Overlap::Unknown) => "the real path of one of them (or of the folder the new one goes in) couldn't be read at the last of up to three looks, half a second apart",
                None => "the new folder was written at or after the last change to the old one (or its times can't all be read)",
            };
            (log::Level::Warn, format!("copied nothing from {} to {}: {why}; an earlier attempt had set the new folder aside and couldn't put it back, so what it held is kept in {}, its credentials taken out; the old folder stays as it was, nothing is marked, and the next start looks again", old.display(), new.display(), aside.display()))
        }
        Err(e) => (log::Level::Warn, format!("copying {} to {} failed: {e}; the next start tries again", old.display(), new.display())),
    })
}

/// The folders Tauri puts an identifier's folders in, worked out the way Tauri does (the `dirs`
/// crate): config, data, local data and cache, and on macOS the logs. Some are the same folder
/// on some systems; `pairs` keeps one of each.
fn bases() -> Vec<PathBuf> {
    let env = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty()).map(PathBuf::from);
    #[cfg(windows)]
    {
        [env("APPDATA"), env("LOCALAPPDATA")].into_iter().flatten().collect()
    }
    #[cfg(target_os = "macos")]
    {
        let Some(home) = env("HOME") else { return Vec::new() };
        vec![home.join("Library/Application Support"), home.join("Library/Caches"), home.join("Library/Logs")]
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let home = env("HOME");
        let xdg = |var: &str, fallback: &str| {
            env(var).filter(|p| p.is_absolute()).or_else(|| home.as_ref().map(|h| h.join(fallback)))
        };
        [xdg("XDG_CONFIG_HOME", ".config"), xdg("XDG_DATA_HOME", ".local/share"), xdg("XDG_CACHE_HOME", ".cache")]
            .into_iter()
            .flatten()
            .collect()
    }
}

/// Each base folder once, as (old folder, new folder).
pub fn pairs(bases: &[PathBuf]) -> Vec<(PathBuf, PathBuf)> {
    let mut seen: Vec<&PathBuf> = Vec::new();
    let mut out = Vec::new();
    for base in bases {
        if seen.contains(&base) {
            continue;
        }
        seen.push(base);
        out.push((base.join(OLD_ID), base.join(ID)));
    }
    out
}

/// One attempt, as `run` makes it, for the tests.
#[cfg(test)]
pub fn copy_if_needed(old: &Path, new: &Path, may_set_aside: bool) -> io::Result<Moved> {
    let mut aside = None;
    let r = copy_once(old, new, may_set_aside, &mut aside, &mut None);
    settle(r, aside)
}

/// Copies `old` to `new` unless `new` holds the marker or there is no `old` folder. Never touches
/// `old`. A `new` that holds anything without the marker is left as it is when it was written at or
/// after `old`'s last change, and otherwise renamed aside (see the module's notes), only once the
/// copy is complete and only when `may_set_aside`; if anything fails, `new` is left
/// as it was. `aside_out` is set when it renames `new` aside, and cleared if it puts it back;
/// `overlap_out` when both are left because of where they lie, and cleared otherwise (each attempt
/// says it afresh).
fn copy_once(old: &Path, new: &Path, may_set_aside: bool, aside_out: &mut Option<PathBuf>, overlap_out: &mut Option<Overlap>) -> io::Result<Moved> {
    *overlap_out = None;
    if fs::symlink_metadata(new.join(MARKER)).is_ok() {
        return Ok(Moved::Skipped);
    }
    // `metadata` follows a symbolic link, so an old folder that links to one elsewhere is copied.
    // Only an old folder that isn't there at all (or isn't a folder) counts as nothing to copy: one
    // that can't be read now (a link to a drive not mounted yet) is an error, tried again later.
    let absent = match fs::metadata(old) {
        Ok(m) => !m.is_dir(),
        Err(e) if e.kind() == io::ErrorKind::NotFound && fs::symlink_metadata(old).is_err_and(|e| e.kind() == io::ErrorKind::NotFound) => true,
        Err(e) => return Err(e),
    };
    if absent {
        // Settled now, folder made if need be (Tauri would make it anyway). Best effort: without
        // it, the same check runs again next start.
        if fs::create_dir_all(new).is_ok() {
            let _ = fs::write(new.join(MARKER), MARKER_TEXT);
        }
        return Ok(Moved::Skipped);
    }
    // An old folder that is, by its real path, the new one, or lies inside it or holds it or its
    // place, there or not (a link made by hand, say): a copy would go onto the folder in
    // use itself, or into the old folder, and set the folder in use aside. Both are left as they
    // are, before any time is compared, and so is a pair whose real paths can't be read. Not
    // marked: the next start decides again.
    if let Some(o) = overlap(old, new) {
        *overlap_out = Some(o);
        return Ok(Moved::LeftInUse);
    }
    let held = match fs::read_dir(new) {
        Ok(mut entries) => entries.next().is_some(),
        Err(e) if e.kind() == io::ErrorKind::NotFound => false,
        Err(e) => return Err(e),
    };
    if held && !may_set_aside {
        return Err(io::Error::other("the new folder holds something but isn't marked as copied, and without the lock file it can't be set aside safely"));
    }
    // A new folder written since the old one last changed holds the newer settings and data (a copy
    // that failed at every start while the app was used for weeks, say): it stays in use, and
    // nothing is copied. A time that can't be read in it counts as newer.
    if held {
        let source = newest(old)?;
        if !newest(new).is_ok_and(|in_use| in_use < source) {
            return Ok(Moved::LeftInUse);
        }
    }
    // A name nothing has, never one cleared first: what an earlier start with the same process id
    // left under this one's usual name can be the old folder itself (a link made by hand to it).
    let partial = free_partial(new)?;
    // On any failure from here on, the temporary copy goes and `new` is as it was.
    let fail = |e: io::Error| {
        let _ = fs::remove_dir_all(&partial);
        Err(e)
    };
    if let Err(e) = copy_dir(old, &partial).and_then(|()| fs::write(partial.join(MARKER), MARKER_TEXT)) {
        return fail(e);
    }
    let aside = if held {
        let aside = match free_name(new) {
            Ok(a) => a,
            Err(e) => return fail(e),
        };
        if let Err(e) = fs::rename(new, &aside) {
            return fail(e);
        }
        *aside_out = Some(aside.clone());
        Some(aside)
    } else {
        // An empty new folder is taken away so the copy can take its place in one rename. One that
        // is a link (moved to another drive before anything was in it, say) can't be on Unix: the
        // copy fails here, with nothing changed. It isn't copied into where it points instead: from
        // here a rename can't reach another drive, files copied straight in would be half a copy
        // that looks like a folder in use if the start is stopped, and a temporary copy over there,
        // credentials and all, is nowhere a later start looks for one to clear.
        if let Err(e) = fs::remove_dir(new) {
            if e.kind() != io::ErrorKind::NotFound {
                return fail(e);
            }
        }
        None
    };
    if let Err(e) = fs::rename(&partial, new) {
        if let Some(aside) = &aside {
            if fs::rename(aside, new).is_ok() {
                *aside_out = None;
            } else {
                strip_credentials(aside);
            }
        }
        return fail(e);
    }
    if let Some(aside) = &aside {
        strip_credentials(aside);
    }
    Ok(Moved::Copied)
}

/// The files in the config folder that hold a credential: the warframe.market sign-in (where there
/// is no keyring) and the confirmed Discord webhook address, whose last part is its token.
fn credential_files() -> [&'static str; 2] {
    [crate::market::TOKEN_FILE, crate::DISCORD_FILE]
}

/// Takes every credential out of a folder set aside for good: it is kept for what else it holds,
/// never read again, and a stale copy of a credential is no use to anyone. Removes the credential
/// files and what `write_atomic` left of them (`.<name>.<pid>.<n>.tmp`, `settings.json`'s too), and
/// empties the Discord address in `settings.json` (`notifyOptions.discord.url`). Only once the
/// setting aside is final (a folder put back stays whole), and best effort. Only in a real folder:
/// a new folder that was a link (to the old folder, say) is set aside as that link, and nothing is
/// changed where it points.
fn strip_credentials(aside: &Path) {
    if !fs::symlink_metadata(aside).is_ok_and(|m| m.is_dir()) {
        return;
    }
    for name in credential_files() {
        let _ = fs::remove_file(aside.join(name));
    }
    if let Ok(entries) = fs::read_dir(aside) {
        let temps: Vec<String> = credential_files().iter().chain(&["settings.json"]).map(|n| format!(".{n}.")).collect();
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.ends_with(".tmp") && temps.iter().any(|t| name.starts_with(t.as_str())) {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
    let settings = aside.join("settings.json");
    if !fs::symlink_metadata(&settings).is_ok_and(|m| m.is_file()) {
        return;
    }
    let Ok(bytes) = fs::read(&settings) else { return };
    let Ok(mut value) = serde_json::from_slice::<serde_json::Value>(&bytes) else { return };
    let Some(url) = value.pointer_mut("/notifyOptions/discord/url") else { return };
    if url.as_str().is_some_and(str::is_empty) {
        return;
    }
    *url = serde_json::Value::String(String::new());
    if let Ok(text) = serde_json::to_vec_pretty(&value) {
        // A new file renamed over it, as the app saves it, so a file linked elsewhere stays as it was.
        let _ = crate::write_atomic(&settings, &text, true);
    }
}

/// The latest change time of a folder, the folders and files in it and the links in it (each link's
/// own time, never what it points to); for the folder itself, through a link too.
fn newest(dir: &Path) -> io::Result<std::time::SystemTime> {
    let mut latest = fs::symlink_metadata(dir)?.modified()?.max(fs::metadata(dir)?.modified()?);
    newest_within(dir, &mut latest)?;
    Ok(latest)
}

fn newest_within(dir: &Path, latest: &mut std::time::SystemTime) -> io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        let meta = fs::symlink_metadata(&path)?;
        *latest = (*latest).max(meta.modified()?);
        if meta.is_dir() {
            newest_within(&path, latest)?;
        }
    }
    Ok(())
}

/// `<new>.<suffix>`, beside `new`.
fn beside(new: &Path, suffix: &str) -> io::Result<PathBuf> {
    let Some(name) = new.file_name() else { return Err(io::Error::other("the new folder has no name")) };
    let mut s = name.to_os_string();
    s.push(".");
    s.push(suffix);
    Ok(new.with_file_name(s))
}

/// The first `<new>.before-copy-<n>` that doesn't exist yet.
fn free_name(new: &Path) -> io::Result<PathBuf> {
    for n in 1..1000 {
        let p = beside(new, &format!("before-copy-{n}"))?;
        if fs::symlink_metadata(&p).is_err_and(|e| e.kind() == io::ErrorKind::NotFound) {
            return Ok(p);
        }
    }
    Err(io::Error::other("no free name to keep the new folder under"))
}

/// The temporary copy's name: `<new>.partial-<pid>`, or with `-<n>` after it where that is taken.
fn free_partial(new: &Path) -> io::Result<PathBuf> {
    let pid = std::process::id();
    for n in 1..1000 {
        let p = beside(new, &if n == 1 { format!("partial-{pid}") } else { format!("partial-{pid}-{n}") })?;
        if fs::symlink_metadata(&p).is_err_and(|e| e.kind() == io::ErrorKind::NotFound) {
            return Ok(p);
        }
    }
    Err(io::Error::other("no free name for the temporary copy"))
}

/// Copies a folder and everything in it, keeping each file's permissions (the warframe.market
/// sign-in file, when the system keyring isn't used, is readable only by you) and, on Unix, each
/// folder's.
/// Symbolic links are copied as links on Unix and left out elsewhere.
fn copy_dir(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let target = to.join(entry.file_name());
        if kind.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else if kind.is_file() {
            fs::copy(entry.path(), &target)?;
        } else if kind.is_symlink() {
            #[cfg(unix)]
            std::os::unix::fs::symlink(fs::read_link(entry.path())?, &target)?;
        }
    }
    // The folder's own permissions (the old folder is readable only by you), but always writable
    // by the app: a read-only copy couldn't take the marker or be cleared after a failure.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(from)?.permissions().mode() | 0o700;
        fs::set_permissions(to, fs::Permissions::from_mode(mode))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A fresh temporary folder for one test, removed when it ends.
    struct Temp(PathBuf);
    impl Temp {
        fn new(tag: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("myorbiter-datamove-{tag}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            Temp(dir)
        }
        fn names(&self) -> Vec<String> {
            let mut n: Vec<_> = fs::read_dir(&self.0).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
            n.sort();
            n
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn sorted(names: &[&str]) -> Vec<String> {
        let mut n: Vec<String> = names.iter().map(|s| s.to_string()).collect();
        n.sort();
        n
    }

    fn fill_old(base: &Path) -> PathBuf {
        let old = base.join(OLD_ID);
        fs::create_dir_all(old.join("logs")).unwrap();
        fs::write(old.join("settings.json"), r#"{"a":1}"#).unwrap();
        fs::write(old.join("logs/orbiter.log"), "a line\n").unwrap();
        old
    }

    fn assert_old_unchanged(old: &Path) {
        assert_eq!(fs::read_to_string(old.join("settings.json")).unwrap(), r#"{"a":1}"#);
        assert_eq!(fs::read_to_string(old.join("logs/orbiter.log")).unwrap(), "a line\n");
        assert!(!old.join(MARKER).exists());
    }

    #[cfg(unix)]
    fn is_root() -> bool {
        fs::read_to_string("/proc/self/status").is_ok_and(|s| s.lines().any(|l| l.starts_with("Uid:") && l.split_whitespace().nth(1) == Some("0")))
    }

    #[test]
    fn the_identifier_is_the_one_in_tauri_conf() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["identifier"], ID);
        assert_ne!(OLD_ID, ID);
    }

    #[test]
    fn copies_everything_when_the_new_folder_is_missing() {
        let t = Temp::new("missing");
        let old = fill_old(&t.0);
        let new = t.0.join(ID);
        assert_eq!(copy_if_needed(&old, &new, true).unwrap(), Moved::Copied);
        assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), r#"{"a":1}"#);
        assert_eq!(fs::read_to_string(new.join("logs/orbiter.log")).unwrap(), "a line\n");
        assert!(new.join(MARKER).is_file());
        assert_old_unchanged(&old);
        // No temporary folder left beside it.
        assert_eq!(t.names(), sorted(&[OLD_ID, ID]));
    }

    #[test]
    fn copies_into_an_empty_new_folder() {
        let t = Temp::new("empty");
        let old = fill_old(&t.0);
        let new = t.0.join(ID);
        fs::create_dir_all(&new).unwrap();
        assert_eq!(copy_if_needed(&old, &new, true).unwrap(), Moved::Copied);
        assert!(new.join("settings.json").is_file());
        assert_eq!(t.names().len(), 2);
    }

    #[test]
    fn a_settled_folder_is_left_as_it_is() {
        let t = Temp::new("twice");
        let old = fill_old(&t.0);
        let new = t.0.join(ID);
        assert_eq!(copy_if_needed(&old, &new, true).unwrap(), Moved::Copied);
        // The app writes to its folder, the old one changes (an older version run again): the
        // next start copies nothing.
        fs::write(new.join("settings.json"), r#"{"b":2}"#).unwrap();
        fs::write(old.join("settings.json"), "changed later").unwrap();
        assert_eq!(copy_if_needed(&old, &new, true).unwrap(), Moved::Skipped);
        assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), r#"{"b":2}"#);
        assert_eq!(t.names().len(), 2);
    }

    #[test]
    fn what_a_start_after_a_failed_copy_wrote_is_set_aside_and_kept() {
        let t = Temp::new("aside");
        let old = fill_old(&t.0);
        let new = t.0.join(ID);
        fs::create_dir_all(&new).unwrap();
        fs::write(new.join("settings.json"), r#"{"b":2}"#).unwrap();
        make_old_newer(&old);
        let aside = t.0.join(format!("{ID}.before-copy-1"));
        assert_eq!(copy_if_needed(&old, &new, true).unwrap(), Moved::CopiedSettingAside(aside.clone()));
        assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), r#"{"a":1}"#);
        assert!(new.join(MARKER).is_file());
        assert_eq!(fs::read_to_string(aside.join("settings.json")).unwrap(), r#"{"b":2}"#);
        assert_old_unchanged(&old);
        // A name already taken isn't reused.
        let t2 = Temp::new("aside2");
        let old2 = fill_old(&t2.0);
        let new2 = t2.0.join(ID);
        fs::create_dir_all(&new2).unwrap();
        fs::write(new2.join("x"), "x").unwrap();
        fs::create_dir_all(t2.0.join(format!("{ID}.before-copy-1"))).unwrap();
        make_old_newer(&old2);
        assert_eq!(copy_if_needed(&old2, &new2, true).unwrap(), Moved::CopiedSettingAside(t2.0.join(format!("{ID}.before-copy-2"))));
        assert!(t2.0.join(format!("{ID}.before-copy-2/x")).is_file());
    }

    #[test]
    fn a_folder_set_aside_keeps_everything_but_the_credentials() {
        let t = Temp::new("strip");
        let old = fill_old(&t.0);
        fs::write(old.join(crate::market::TOKEN_FILE), "old token").unwrap();
        let new = t.0.join(ID);
        fs::create_dir_all(new.join("sub")).unwrap();
                fs::write(new.join(crate::market::TOKEN_FILE), "token").unwrap();
        fs::write(new.join(".market-token.123.4.tmp"), "token").unwrap();
        fs::write(new.join(crate::DISCORD_FILE), "https://discord.com/api/webhooks/1/x").unwrap();
        fs::write(new.join(".discord-webhook.123.5.tmp"), "https://discord.com/api/webhooks/1/x").unwrap();
        fs::write(new.join(".settings.json.123.6.tmp"), "{}").unwrap();
        fs::write(new.join("other.json"), r#"{"b":2}"#).unwrap();
        fs::write(new.join("sub").join(crate::market::TOKEN_FILE), "not the sign-in").unwrap();
        fs::write(new.join("settings.json"), r#"{"b":2,"notifyOptions":{"toasts":true,"discord":{"url":"https://discord.com/api/webhooks/1/x","kinds":["sold"]}}}"#).unwrap();
        make_old_newer(&old);
        let aside = t.0.join(format!("{ID}.before-copy-1"));
        assert_eq!(copy_if_needed(&old, &new, true).unwrap(), Moved::CopiedSettingAside(aside.clone()));
        for gone in [crate::market::TOKEN_FILE, ".market-token.123.4.tmp", crate::DISCORD_FILE, ".discord-webhook.123.5.tmp", ".settings.json.123.6.tmp"] {
            assert!(!aside.join(gone).exists(), "{gone}");
        }
        assert_eq!(fs::read_to_string(aside.join("other.json")).unwrap(), r#"{"b":2}"#);
        let settings: serde_json::Value = serde_json::from_str(&fs::read_to_string(aside.join("settings.json")).unwrap()).unwrap();
        assert_eq!(settings, serde_json::json!({"b": 2, "notifyOptions": {"toasts": true, "discord": {"url": "", "kinds": ["sold"]}}}));
        assert!(aside.join("sub").join(crate::market::TOKEN_FILE).is_file(), "only the config folder's own");
        // The copy in place keeps the old folder's sign-in file, and the old folder its own.
        assert_eq!(fs::read_to_string(new.join(crate::market::TOKEN_FILE)).unwrap(), "old token");
        assert_eq!(fs::read_to_string(old.join(crate::market::TOKEN_FILE)).unwrap(), "old token");
    }

    #[test]
    fn without_an_old_folder_nothing_is_copied_now_or_later() {
        let t = Temp::new("none");
        let old = t.0.join(OLD_ID);
        let new = t.0.join(ID);
        assert_eq!(copy_if_needed(&old, &new, true).unwrap(), Moved::Skipped);
        // The folder is made and marked settled at once, so an old folder made later (an older
        // version run after this one) isn't copied over what this one writes.
        assert!(new.join(MARKER).is_file());
        fs::write(new.join("settings.json"), r#"{"b":2}"#).unwrap();
        fill_old(&t.0);
        assert_eq!(copy_if_needed(&old, &new, true).unwrap(), Moved::Skipped);
        assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), r#"{"b":2}"#);
        assert_eq!(t.names().len(), 2);
        // A file where the old folder would be isn't a folder to copy either.
        let t2 = Temp::new("none2");
        fs::write(t2.0.join(OLD_ID), "not a folder").unwrap();
        assert_eq!(copy_if_needed(&t2.0.join(OLD_ID), &t2.0.join(ID), true).unwrap(), Moved::Skipped);
        assert!(t2.0.join(ID).join(MARKER).is_file());
    }

    #[cfg(unix)]
    #[test]
    fn an_old_folder_that_is_a_link_is_copied() {
        let t = Temp::new("link");
        let real = t.0.join("elsewhere");
        fs::create_dir_all(&real).unwrap();
        fs::write(real.join("settings.json"), r#"{"a":1}"#).unwrap();
        let old = t.0.join(OLD_ID);
        std::os::unix::fs::symlink(&real, &old).unwrap();
        let new = t.0.join(ID);
        assert_eq!(copy_if_needed(&old, &new, true).unwrap(), Moved::Copied);
        assert!(fs::symlink_metadata(&new).unwrap().is_dir(), "a real folder, not a link");
        assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), r#"{"a":1}"#);
        assert!(fs::symlink_metadata(&old).unwrap().file_type().is_symlink());
        assert!(!real.join(MARKER).exists());
    }

    #[cfg(unix)]
    #[test]
    fn a_new_folder_that_is_a_link_is_set_aside_and_where_it_points_is_left_alone() {
        let t = Temp::new("newlink");
        let old = fill_old(&t.0);
        let real = t.0.join("elsewhere");
        fs::create_dir_all(&real).unwrap();
        let settings = r#"{"notifyOptions":{"discord":{"url":"https://discord.com/api/webhooks/1/x"}}}"#;
        fs::write(real.join("settings.json"), settings).unwrap();
        fs::write(real.join(crate::market::TOKEN_FILE), "token").unwrap();
        fs::write(real.join(crate::DISCORD_FILE), "https://discord.com/api/webhooks/1/x").unwrap();
        let new = t.0.join(ID);
        std::os::unix::fs::symlink(&real, &new).unwrap();
        make_old_newer(&old);
        let aside = t.0.join(format!("{ID}.before-copy-1"));
        assert_eq!(copy_if_needed(&old, &new, true).unwrap(), Moved::CopiedSettingAside(aside.clone()));
        assert!(fs::symlink_metadata(&aside).unwrap().file_type().is_symlink());
        assert!(fs::symlink_metadata(&new).unwrap().is_dir(), "a real folder now");
        assert_eq!(fs::read_to_string(real.join("settings.json")).unwrap(), settings);
        assert!(real.join(crate::market::TOKEN_FILE).is_file());
        assert!(real.join(crate::DISCORD_FILE).is_file());
        clear_partials(&old, &new);
        assert_eq!(fs::read_to_string(real.join("settings.json")).unwrap(), settings);
        assert!(real.join(crate::market::TOKEN_FILE).is_file());
    }

    #[cfg(unix)]
    #[test]
    fn a_settings_file_hard_linked_elsewhere_is_replaced_not_written_through() {
        let t = Temp::new("settingshard");
        let elsewhere = t.0.join("elsewhere.json");
        let settings = r#"{"notifyOptions":{"discord":{"url":"https://discord.com/api/webhooks/1/x"}}}"#;
        fs::write(&elsewhere, settings).unwrap();
        let aside = t.0.join(format!("{ID}.before-copy-1"));
        fs::create_dir_all(&aside).unwrap();
        fs::hard_link(&elsewhere, aside.join("settings.json")).unwrap();
        strip_credentials(&aside);
        assert_eq!(fs::read_to_string(&elsewhere).unwrap(), settings);
        let stripped: serde_json::Value = serde_json::from_str(&fs::read_to_string(aside.join("settings.json")).unwrap()).unwrap();
        assert_eq!(stripped["notifyOptions"]["discord"]["url"], "");
    }

    #[cfg(unix)]
    #[test]
    fn a_settings_file_that_is_a_link_is_left_alone() {
        let t = Temp::new("settingslink");
        let elsewhere = t.0.join("elsewhere.json");
        let settings = r#"{"notifyOptions":{"discord":{"url":"https://discord.com/api/webhooks/1/x"}}}"#;
        fs::write(&elsewhere, settings).unwrap();
        let aside = t.0.join(format!("{ID}.before-copy-1"));
        fs::create_dir_all(&aside).unwrap();
        std::os::unix::fs::symlink(&elsewhere, aside.join("settings.json")).unwrap();
        strip_credentials(&aside);
        assert_eq!(fs::read_to_string(&elsewhere).unwrap(), settings);
    }

    #[cfg(unix)]
    #[test]
    fn keeps_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let t = Temp::new("perms");
        let old = fill_old(&t.0);
        fs::write(old.join("market-token"), "secret").unwrap();
        fs::set_permissions(old.join("market-token"), fs::Permissions::from_mode(0o600)).unwrap();
        fs::set_permissions(&old, fs::Permissions::from_mode(0o700)).unwrap();
        let new = t.0.join(ID);
        assert_eq!(copy_if_needed(&old, &new, true).unwrap(), Moved::Copied);
        assert_eq!(fs::metadata(new.join("market-token")).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(fs::metadata(&new).unwrap().permissions().mode() & 0o777, 0o700);
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_copy_changes_nothing_and_is_tried_again_after_the_app_wrote_its_defaults() {
        use std::os::unix::fs::PermissionsExt;
        // Root reads everything, so the unreadable file below wouldn't fail for it.
        if is_root() {
            return;
        }
        let t = Temp::new("fail");
        let old = fill_old(&t.0);
        fs::write(old.join("unreadable"), "x").unwrap();
        fs::set_permissions(old.join("unreadable"), fs::Permissions::from_mode(0o000)).unwrap();
        let new = t.0.join(ID);
        assert!(copy_if_needed(&old, &new, true).is_err());
        assert!(!new.exists(), "half a copy would count as already there");
        assert_eq!(t.names(), vec![OLD_ID.to_string()], "no temporary folder left");
        // The start goes on, and the app writes its defaults to the new folder.
        fs::create_dir_all(&new).unwrap();
        fs::write(new.join("settings.json"), r#"{"b":2}"#).unwrap();
        // Written since the old folder last changed: the new folder stays in use as it is, nothing
        // copied, nothing set aside.
        assert_eq!(copy_if_needed(&old, &new, true).unwrap(), Moved::LeftInUse);
        assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), r#"{"b":2}"#);
        assert!(!new.join(MARKER).exists());
        assert_eq!(t.names().len(), 2, "{:?}", t.names());
        // The old folder changed since (the old version run again), and the copy still fails: the
        // new folder stays as it is, nothing set aside.
        make_old_newer(&old);
        assert!(copy_if_needed(&old, &new, true).is_err());
        assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), r#"{"b":2}"#);
        assert!(!new.join(MARKER).exists());
        assert_eq!(t.names().len(), 2, "{:?}", t.names());
        // Once it can be read, the next start copies, keeping the defaults aside.
        fs::set_permissions(old.join("unreadable"), fs::Permissions::from_mode(0o600)).unwrap();
        let aside = t.0.join(format!("{ID}.before-copy-1"));
        assert_eq!(copy_if_needed(&old, &new, true).unwrap(), Moved::CopiedSettingAside(aside.clone()));
        assert!(new.join("unreadable").is_file());
        assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), r#"{"a":1}"#);
        assert_eq!(fs::read_to_string(aside.join("settings.json")).unwrap(), r#"{"b":2}"#);
        assert_eq!(copy_if_needed(&old, &new, true).unwrap(), Moved::Skipped);
    }

    #[test]
    fn a_second_start_finds_the_lock_taken() {
        let t = Temp::new("lock");
        let path = t.0.join(format!("{ID}.lock"));
        let first = lock(&path);
        assert!(matches!(first, Lock::Held(_)), "{first:?}");
        assert!(matches!(lock(&path), Lock::Busy));
        drop(first);
        assert!(matches!(lock(&path), Lock::Held(_)), "free again once the first start has ended");
        assert!(matches!(lock(&t.0.join("no-such-folder/x.lock")), Lock::Unavailable));
        assert!(lock_waiting(&t.0.join("no-such-folder/x.lock"), Duration::ZERO).is_none());
    }

    #[test]
    fn a_second_start_waits_for_the_copy_then_leaves_a_running_app_alone() {
        let t = Temp::new("may");
        let copy = t.0.join(format!("{ID}.copy.lock"));
        let running = t.0.join(format!("{ID}.lock"));
        // The first start: copying, and then running.
        let first_copy = lock_waiting(&copy, Duration::ZERO).unwrap();
        // A start stopped mid-copy doesn't hold up the next one for good.
        let started = std::time::Instant::now();
        assert!(lock_waiting(&copy, Duration::from_millis(300)).is_none());
        assert!(started.elapsed() >= Duration::from_millis(250));
        let (may1, first_running) = decide(true, &running, true);
        assert_eq!(may1, May::SetAside);
        assert!(first_running.is_some());
        // A second start waits while the first copies...
        let started = std::time::Instant::now();
        let release = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(300));
            drop(first_copy);
        });
        let second_copy = lock_waiting(&copy, Duration::from_secs(10)).unwrap();
        assert!(started.elapsed() >= Duration::from_millis(250), "it waited for the copy");
        release.join().unwrap();
        // ...and then, with the first one running, does nothing, waiting or not.
        assert_eq!(decide(true, &running, false).0, May::Nothing);
        assert_eq!(decide(true, &running, true).0, May::Nothing);
        drop(second_copy);
        // Once the first one has ended, the next start may set aside.
        drop(first_running);
        assert_eq!(decide(true, &running, false).0, May::SetAside);
        // Without the copy lock, or without the running one, only copying into an empty place.
        assert_eq!(decide(false, &t.0.join("other.lock"), false).0, May::CopyOnly);
        assert_eq!(decide(true, &t.0.join("no-such-folder/x.lock"), false).0, May::CopyOnly);
    }

    #[test]
    fn a_folder_set_aside_is_named_even_when_a_later_attempt_copies() {
        let aside = PathBuf::from("/base/x.before-copy-1");
        assert_eq!(settle(Ok(Moved::Copied), Some(aside.clone())).unwrap(), Moved::CopiedSettingAside(aside.clone()));
        let e = settle(Err(io::Error::other("busy")), Some(aside)).unwrap_err().to_string();
        assert!(e.contains("before-copy-1"), "{e}");
        assert_eq!(settle(Ok(Moved::Copied), None).unwrap(), Moved::Copied);
    }

    #[test]
    fn without_the_lock_a_held_folder_is_not_set_aside() {
        let t = Temp::new("nolock");
        let old = fill_old(&t.0);
        let new = t.0.join(ID);
        fs::create_dir_all(&new).unwrap();
        fs::write(new.join("settings.json"), r#"{"b":2}"#).unwrap();
        assert!(copy_if_needed(&old, &new, false).is_err());
        assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), r#"{"b":2}"#);
        assert_eq!(t.names().len(), 2, "{:?}", t.names());
        // A missing folder is still copied without it.
        let t2 = Temp::new("nolock2");
        let old2 = fill_old(&t2.0);
        assert_eq!(copy_if_needed(&old2, &t2.0.join(ID), false).unwrap(), Moved::Copied);
    }

    #[test]
    fn leftover_partial_copies_are_cleared() {
        let t = Temp::new("partials");
        let new = t.0.join(ID);
        fs::create_dir_all(t.0.join(format!("{ID}.partial-12345/sub"))).unwrap();
        let aside = t.0.join(format!("{ID}.before-copy-1"));
        fs::create_dir_all(&aside).unwrap();
        fs::write(aside.join(crate::market::TOKEN_FILE), "token").unwrap();
        fs::write(aside.join("settings.json"), "{}").unwrap();
        fs::create_dir_all(t.0.join(OLD_ID)).unwrap();
        fs::create_dir_all(&new).unwrap();
        fs::write(new.join(crate::market::TOKEN_FILE), "token").unwrap();
        clear_partials(&t.0.join(OLD_ID), &new);
        assert_eq!(t.names(), sorted(&[OLD_ID, ID, &format!("{ID}.before-copy-1")]));
        // A folder set aside by a start stopped before the copy took its place loses its credentials.
        assert!(!aside.join(crate::market::TOKEN_FILE).exists());
        assert!(aside.join("settings.json").exists());
        assert!(new.join(crate::market::TOKEN_FILE).exists());
    }

    #[cfg(unix)]
    #[test]
    fn an_old_folder_that_cannot_be_reached_is_an_error_not_nothing() {
        let t = Temp::new("dangling");
        let old = t.0.join(OLD_ID);
        std::os::unix::fs::symlink(t.0.join("not-mounted"), &old).unwrap();
        let new = t.0.join(ID);
        fs::create_dir_all(&new).unwrap();
        fs::write(new.join("settings.json"), r#"{"b":2}"#).unwrap();
        assert!(copy_if_needed(&old, &new, true).is_err());
        assert!(!new.join(MARKER).exists(), "not settled: copied once it can be reached");
        assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), r#"{"b":2}"#);
    }

    #[cfg(unix)]
    #[test]
    fn a_read_only_old_folder_gives_a_writable_copy() {
        use std::os::unix::fs::PermissionsExt;
        if is_root() {
            return;
        }
        let t = Temp::new("readonly");
        let old = fill_old(&t.0);
        fs::set_permissions(old.join("logs"), fs::Permissions::from_mode(0o500)).unwrap();
        fs::set_permissions(&old, fs::Permissions::from_mode(0o500)).unwrap();
        let new = t.0.join(ID);
        assert_eq!(copy_if_needed(&old, &new, true).unwrap(), Moved::Copied);
        assert_eq!(fs::metadata(&new).unwrap().permissions().mode() & 0o777, 0o700);
        assert_eq!(fs::metadata(new.join("logs")).unwrap().permissions().mode() & 0o777, 0o700);
        assert!(new.join(MARKER).is_file());
        assert_eq!(fs::metadata(&old).unwrap().permissions().mode() & 0o777, 0o500, "the old folder is untouched");
        fs::set_permissions(&old, fs::Permissions::from_mode(0o700)).unwrap();
        fs::set_permissions(old.join("logs"), fs::Permissions::from_mode(0o700)).unwrap();
    }

    /// Dates a file `shift` back from now, or forward when `back` is false.
    fn date_file(path: &Path, shift: Duration, back: bool) {
        let now = std::time::SystemTime::now();
        let when = if back { now - shift } else { now + shift };
        fs::OpenOptions::new().write(true).open(path).unwrap().set_modified(when).unwrap();
    }

    /// The old folder changed after the new one was last written (the old version run again since):
    /// its files are dated an hour ahead.
    fn make_old_newer(old: &Path) {
        for file in ["settings.json", "logs/orbiter.log"] {
            date_file(&old.join(file), Duration::from_secs(3600), false);
        }
    }

    #[test]
    fn a_late_copy_leaves_a_folder_in_use_written_since_alone() {
        let t = Temp::new("late");
        // The folder before the rename, last written weeks ago.
        let old = fill_old(&t.0);
        let weeks = Duration::from_secs(60 * 60 * 24 * 21);
        date_file(&old.join("settings.json"), weeks, true);
        date_file(&old.join("logs/orbiter.log"), weeks, true);
        // The folder in use since then, written by every start whose copy failed.
        let new = t.0.join(ID);
        fs::create_dir_all(&new).unwrap();
        fs::write(new.join("settings.json"), r#"{"b":2}"#).unwrap();
        fs::write(new.join(crate::market::TOKEN_FILE), "token").unwrap();
        // The copy now succeeds.
        let r = copy_if_needed(&old, &new, true);
        assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), r#"{"b":2}"#, "newer settings replaced by older ones");
        assert_eq!(fs::read_to_string(new.join(crate::market::TOKEN_FILE)).unwrap(), "token", "signed out");
        assert!(!new.join(MARKER).exists());
        assert_eq!(t.names(), sorted(&[OLD_ID, ID]), "nothing set aside, no temporary copy left");
        assert_old_unchanged(&old);
        assert_eq!(r.unwrap(), Moved::LeftInUse);
        // A second start does the same.
        assert_eq!(copy_if_needed(&old, &new, true).unwrap(), Moved::LeftInUse);
        assert_eq!(t.names(), sorted(&[OLD_ID, ID]));
        // A folder in use dated at the same moment as the last change to the old one is left too.
        let t2 = Temp::new("late2");
        let old2 = fill_old(&t2.0);
        let new2 = t2.0.join(ID);
        fs::create_dir_all(&new2).unwrap();
        fs::write(new2.join("settings.json"), r#"{"b":2}"#).unwrap();
        let same = std::time::SystemTime::now() + Duration::from_secs(3600);
        for f in [old2.join("settings.json"), old2.join("logs/orbiter.log"), new2.join("settings.json")] {
            fs::OpenOptions::new().write(true).open(f).unwrap().set_modified(same).unwrap();
        }
        assert_eq!(copy_if_needed(&old2, &new2, true).unwrap(), Moved::LeftInUse);
        assert_eq!(fs::read_to_string(new2.join("settings.json")).unwrap(), r#"{"b":2}"#);
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_in_use_whose_times_cannot_all_be_read_is_left_alone() {
        use std::os::unix::fs::PermissionsExt;
        // Root reads everything, so the closed folder below wouldn't fail for it.
        if is_root() {
            return;
        }
        let t = Temp::new("closed");
        let old = fill_old(&t.0);
        let new = t.0.join(ID);
        fs::create_dir_all(new.join("closed")).unwrap();
        fs::write(new.join("settings.json"), r#"{"b":2}"#).unwrap();
        fs::set_permissions(new.join("closed"), fs::Permissions::from_mode(0o000)).unwrap();
        // Even with the old folder changed since, what can't be read in the folder in use counts as newer.
        make_old_newer(&old);
        let r = copy_if_needed(&old, &new, true);
        fs::set_permissions(new.join("closed"), fs::Permissions::from_mode(0o700)).unwrap();
        assert_eq!(r.unwrap(), Moved::LeftInUse);
        assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), r#"{"b":2}"#);
        assert_eq!(t.names(), sorted(&[OLD_ID, ID]));
    }

    /// Everything in a folder, for comparing before and after: each entry's path inside it, its
    /// kind, its bytes (a file) or target (a link), its modification time and its permissions;
    /// the folder's own too.
    fn snapshot(dir: &Path) -> Vec<(PathBuf, String, Vec<u8>, std::time::SystemTime, String)> {
        fn walk(root: &Path, dir: &Path, out: &mut Vec<(PathBuf, String, Vec<u8>, std::time::SystemTime, String)>) {
            let mut entries: Vec<_> = fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).collect();
            entries.sort();
            for path in entries {
                let meta = fs::symlink_metadata(&path).unwrap();
                let rel = path.strip_prefix(root).unwrap().to_path_buf();
                let perms = format!("{:?}", meta.permissions());
                if meta.file_type().is_symlink() {
                    out.push((rel, "link".into(), fs::read_link(&path).unwrap().into_os_string().into_encoded_bytes(), meta.modified().unwrap(), perms));
                } else if meta.is_dir() {
                    out.push((rel, "dir".into(), Vec::new(), meta.modified().unwrap(), perms));
                    walk(root, &path, out);
                } else {
                    out.push((rel, "file".into(), fs::read(&path).unwrap(), meta.modified().unwrap(), perms));
                }
            }
        }
        let meta = fs::symlink_metadata(dir).unwrap();
        let mut out = vec![(PathBuf::new(), "top".into(), Vec::new(), meta.modified().unwrap(), format!("{:?}", meta.permissions()))];
        walk(dir, dir, &mut out);
        out
    }

    /// The folder before the rename, last written weeks ago, and a folder in use written since,
    /// with a sign-in.
    fn folder_in_use_written_since(t: &Temp) -> (PathBuf, PathBuf) {
        let old = fill_old(&t.0);
        let weeks = Duration::from_secs(60 * 60 * 24 * 21);
        date_file(&old.join("settings.json"), weeks, true);
        date_file(&old.join("logs/orbiter.log"), weeks, true);
        let new = t.0.join(ID);
        fs::create_dir_all(&new).unwrap();
        fs::write(new.join("settings.json"), r#"{"b":2}"#).unwrap();
        fs::write(new.join(crate::market::TOKEN_FILE), "token").unwrap();
        (old, new)
    }

    #[test]
    fn a_later_write_to_the_old_folder_does_not_set_the_folder_in_use_aside() {
        let t = Temp::new("final");
        let (old, new) = folder_in_use_written_since(&t);
        let first = snapshot(&old);
        // A start leaves the folder in use as it is, and marks it: that is final.
        assert_eq!(start_pair(&old, &new, May::SetAside).unwrap(), Moved::LeftInUseForGood);
        assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), r#"{"b":2}"#);
        assert_eq!(fs::read_to_string(new.join(MARKER)).unwrap(), MARKER_LEFT_TEXT);
        assert_eq!(snapshot(&old), first, "the old folder is untouched");
        // Then something writes to the old folder: an old version run once, a file replaced, a
        // backup put back, a clock set ahead.
        make_old_newer(&old);
        fs::write(old.join("restored.json"), "{}").unwrap();
        let before = snapshot(&old);
        // The next starts still leave the folder in use, sign-in and all, and set nothing aside.
        for _ in 0..2 {
            assert_eq!(start_pair(&old, &new, May::SetAside).unwrap(), Moved::Skipped);
            assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), r#"{"b":2}"#, "the folder in use replaced by the old one");
            assert_eq!(fs::read_to_string(new.join(crate::market::TOKEN_FILE)).unwrap(), "token", "signed out");
            assert_eq!(t.names(), sorted(&[OLD_ID, ID]), "nothing set aside, no temporary copy left");
        }
        assert_eq!(snapshot(&old), before, "the old folder is untouched");
    }

    /// What the folder in use holds, but for its own time and the marker.
    fn held(new: &Path) -> Vec<(PathBuf, String, Vec<u8>, std::time::SystemTime, String)> {
        snapshot(new).into_iter().filter(|(p, kind, ..)| kind != "top" && p != Path::new(MARKER)).collect()
    }

    #[test]
    fn the_marker_for_a_folder_left_in_use_is_written_after_that_decision_only() {
        // Left in use: marked, and nothing else in it changed.
        let t = Temp::new("only-left");
        let (old, new) = folder_in_use_written_since(&t);
        let (old_before, new_before) = (snapshot(&old), held(&new));
        assert_eq!(start_pair(&old, &new, May::SetAside).unwrap(), Moved::LeftInUseForGood);
        assert_eq!(fs::read_to_string(new.join(MARKER)).unwrap(), MARKER_LEFT_TEXT);
        assert_eq!(held(&new), new_before);
        assert_eq!(snapshot(&old), old_before);
        assert_eq!(t.names(), sorted(&[OLD_ID, ID]));
        // Copied into a missing folder, or an empty one: the copy's own marker.
        for (tag, make) in [("only-missing", false), ("only-empty", true)] {
            let t = Temp::new(tag);
            let old = fill_old(&t.0);
            let new = t.0.join(ID);
            if make {
                fs::create_dir_all(&new).unwrap();
            }
            let before = snapshot(&old);
            assert_eq!(start_pair(&old, &new, May::SetAside).unwrap(), Moved::Copied);
            assert_eq!(fs::read_to_string(new.join(MARKER)).unwrap(), MARKER_TEXT, "{tag}");
            assert_eq!(snapshot(&old), before, "{tag}");
        }
        // Set aside and copied (the old folder changed since): the copy's own marker.
        let t = Temp::new("only-aside");
        let old = fill_old(&t.0);
        let new = t.0.join(ID);
        fs::create_dir_all(&new).unwrap();
        fs::write(new.join("settings.json"), r#"{"b":2}"#).unwrap();
        make_old_newer(&old);
        assert!(matches!(start_pair(&old, &new, May::SetAside).unwrap(), Moved::CopiedSettingAside(_)));
        assert_eq!(fs::read_to_string(new.join(MARKER)).unwrap(), MARKER_TEXT);
        // No old folder: the marker that says so.
        let t = Temp::new("only-none");
        let new = t.0.join(ID);
        assert_eq!(start_pair(&t.0.join(OLD_ID), &new, May::SetAside).unwrap(), Moved::Skipped);
        assert_eq!(fs::read_to_string(new.join(MARKER)).unwrap(), MARKER_TEXT);
        // Already marked: skipped, the marker as it was.
        let old = fill_old(&t.0);
        assert_eq!(start_pair(&old, &new, May::SetAside).unwrap(), Moved::Skipped);
        assert_eq!(fs::read_to_string(new.join(MARKER)).unwrap(), MARKER_TEXT);
        // Without the locks, a folder holding something is an error: no marker.
        let t = Temp::new("only-nolock");
        let (old, new) = folder_in_use_written_since(&t);
        let new_before = held(&new);
        assert!(start_pair(&old, &new, May::CopyOnly).is_err());
        assert!(!new.join(MARKER).exists());
        assert_eq!(held(&new), new_before);
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_start_writes_no_marker() {
        // An old folder that can't be reached now: an error, tried again later, never marked.
        let t = Temp::new("only-err");
        let old = t.0.join(OLD_ID);
        std::os::unix::fs::symlink(t.0.join("not-mounted"), &old).unwrap();
        let new = t.0.join(ID);
        fs::create_dir_all(&new).unwrap();
        fs::write(new.join("settings.json"), r#"{"b":2}"#).unwrap();
        assert!(start_pair(&old, &new, May::SetAside).is_err());
        assert!(!new.join(MARKER).exists());
        assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), r#"{"b":2}"#);
        assert_eq!(fs::read_dir(&new).unwrap().count(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_in_use_that_cannot_take_the_marker_is_left_and_decided_again() {
        use std::os::unix::fs::PermissionsExt;
        // Root writes everywhere, so the read-only folder below wouldn't refuse it.
        if is_root() {
            return;
        }
        let t = Temp::new("readonly-new");
        let (old, new) = folder_in_use_written_since(&t);
        let (old_before, new_before) = (snapshot(&old), snapshot(&new));
        fs::set_permissions(&new, fs::Permissions::from_mode(0o500)).unwrap();
        let r = start_pair(&old, &new, May::SetAside);
        let new_after = snapshot(&new);
        fs::set_permissions(&new, fs::Permissions::from_mode(0o700)).unwrap();
        assert_eq!(r.unwrap(), Moved::LeftInUse, "left for this start, not final");
        assert!(!new.join(MARKER).exists());
        assert_eq!(new_after.len(), new_before.len(), "no marker, no temporary file: {new_after:?}");
        assert_eq!(new_after[1..], new_before[1..]);
        assert_eq!(snapshot(&old), old_before);
        assert_eq!(t.names(), sorted(&[OLD_ID, ID]));
        // Once it can be written, the next start decides again and marks it.
        assert_eq!(start_pair(&old, &new, May::SetAside).unwrap(), Moved::LeftInUseForGood);
        assert_eq!(fs::read_to_string(new.join(MARKER)).unwrap(), MARKER_LEFT_TEXT);
        assert_eq!(snapshot(&old), old_before);
    }

    #[cfg(unix)]
    #[test]
    fn nothing_is_marked_where_the_old_folder_is() {
        // A folder in use that is a link to the old folder: left as it is, unmarked.
        let t = Temp::new("link-to-old");
        let old = fill_old(&t.0);
        let new = t.0.join(ID);
        std::os::unix::fs::symlink(&old, &new).unwrap();
        let before = snapshot(&old);
        assert_eq!(start_pair(&old, &new, May::SetAside).unwrap(), Moved::LeftInUse);
        assert_eq!(snapshot(&old), before);
        assert!(!old.join(MARKER).exists());
        assert_eq!(t.names(), sorted(&[OLD_ID, ID]));
        // An old folder that is a link to the folder in use: the same folder, unmarked.
        let t = Temp::new("old-link-to-new");
        let new = t.0.join(ID);
        fs::create_dir_all(&new).unwrap();
        let old = t.0.join(OLD_ID);
        std::os::unix::fs::symlink(&new, &old).unwrap();
        // Written after the link was made, so the folder in use is the newer.
        fs::write(new.join("settings.json"), r#"{"b":2}"#).unwrap();
        let before = snapshot(&new);
        assert_eq!(start_pair(&old, &new, May::SetAside).unwrap(), Moved::LeftInUse);
        assert_eq!(snapshot(&new), before);
        assert!(!new.join(MARKER).exists());
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_in_use_whose_times_cannot_all_be_read_is_not_marked_and_decided_again() {
        use std::os::unix::fs::PermissionsExt;
        // Root reads everything, so the closed folder below wouldn't fail for it.
        if is_root() {
            return;
        }
        // The folder in use written since, and the old folder changed after it: with a time that
        // can't be read, the folder in use is left for this start only, unmarked.
        for old_newer in [false, true] {
            let t = Temp::new(if old_newer { "closed-mark-older" } else { "closed-mark" });
            let (old, new) = folder_in_use_written_since(&t);
            fs::create_dir_all(new.join("closed")).unwrap();
            if old_newer {
                make_old_newer(&old);
            }
            let old_before = snapshot(&old);
            fs::set_permissions(new.join("closed"), fs::Permissions::from_mode(0o000)).unwrap();
            let r = start_pair(&old, &new, May::SetAside);
            fs::set_permissions(new.join("closed"), fs::Permissions::from_mode(0o700)).unwrap();
            assert_eq!(r.unwrap(), Moved::LeftInUse, "old newer: {old_newer}");
            assert!(!new.join(MARKER).exists(), "old newer: {old_newer}");
            assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), r#"{"b":2}"#);
            assert_eq!(t.names(), sorted(&[OLD_ID, ID]));
            assert_eq!(snapshot(&old), old_before);
            // Readable again: the next start decides again, from the times.
            let r = start_pair(&old, &new, May::SetAside).unwrap();
            if old_newer {
                assert_eq!(r, Moved::CopiedSettingAside(t.0.join(format!("{ID}.before-copy-1"))));
            } else {
                assert_eq!(r, Moved::LeftInUseForGood);
                assert_eq!(fs::read_to_string(new.join(MARKER)).unwrap(), MARKER_LEFT_TEXT);
            }
            assert_eq!(snapshot(&old), old_before);
        }
    }

    #[test]
    fn the_marker_says_whether_the_folder_was_left_or_copied() {
        let t = Temp::new("says");
        let dir = t.0.join("x");
        fs::create_dir_all(&dir).unwrap();
        assert!(!marker_says_left(&dir), "no marker");
        for (text, left) in [(MARKER_LEFT_TEXT, true), (MARKER_TEXT, false), ("", false), ("left-in-use\r\nWindows line end\r\n", true), ("left-in-use", true), ("left-in-use-not\n", false), ("left-in\n", false), ("x\nleft-in-use\n", false)] {
            fs::write(dir.join(MARKER), text).unwrap();
            assert_eq!(marker_says_left(&dir), left, "{text:?}");
        }
        // What a start that leaves the folder in use writes, and what a copy writes.
        let t = Temp::new("says-start");
        let (old, new) = folder_in_use_written_since(&t);
        assert_eq!(start_pair(&old, &new, May::SetAside).unwrap(), Moved::LeftInUseForGood);
        assert!(marker_says_left(&new));
        let t = Temp::new("says-copy");
        let old = fill_old(&t.0);
        let new = t.0.join(ID);
        assert_eq!(start_pair(&old, &new, May::SetAside).unwrap(), Moved::Copied);
        assert!(!marker_says_left(&new));
        assert!(!marker_says_left(&old));
    }

    /// Dates everything in `dir` an hour back, the folder itself last (a link left as it is).
    #[cfg(unix)]
    fn date_tree_back(dir: &Path) {
        let hour = std::time::SystemTime::now() - Duration::from_secs(3600);
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            let meta = fs::symlink_metadata(&path).unwrap();
            if meta.is_dir() {
                date_tree_back(&path);
            } else if meta.is_file() {
                fs::OpenOptions::new().write(true).open(&path).unwrap().set_modified(hour).unwrap();
            }
        }
        fs::File::open(dir).unwrap().set_modified(hour).unwrap();
    }

    /// A folder in use with settings, a sign-in and a subfolder `inner` holding a file, all dated
    /// an hour back.
    #[cfg(unix)]
    fn folder_in_use_dated_back(new: &Path) {
        fs::create_dir_all(new.join("inner")).unwrap();
        fs::write(new.join("settings.json"), r#"{"b":2}"#).unwrap();
        fs::write(new.join(crate::market::TOKEN_FILE), "token").unwrap();
        fs::write(new.join("inner/data.json"), "[1]").unwrap();
        date_tree_back(new);
    }

    /// Runs one start on a pair that must be left exactly as it is: nothing copied, set aside or
    /// marked, and nothing in either folder, or beside them, changed.
    #[cfg(unix)]
    fn left_untouched(t: &Temp, old: &Path, new: &Path, may: May) {
        let (old_before, new_before, names) = (snapshot(old), snapshot(new), t.names());
        assert_eq!(start_pair(old, new, may).unwrap(), Moved::LeftInUse, "{may:?}");
        assert_eq!(snapshot(old), old_before, "the old folder changed ({may:?})");
        assert_eq!(snapshot(new), new_before, "the folder in use changed ({may:?})");
        assert_eq!(t.names(), names, "something set aside or left beside them ({may:?})");
        assert!(!new.join(MARKER).exists() && !old.join(MARKER).exists());
    }

    #[cfg(unix)]
    #[test]
    fn an_old_folder_that_is_a_link_to_the_folder_in_use_is_never_copied_onto_it() {
        // The folder in use, last written an hour ago, and the old folder made since as a link to
        // it: by its own time the link is newer than everything in the folder.
        let t = Temp::new("old-is-new");
        let new = t.0.join(ID);
        folder_in_use_dated_back(&new);
        let old = t.0.join(OLD_ID);
        std::os::unix::fs::symlink(&new, &old).unwrap();
        left_untouched(&t, &old, &new, May::SetAside);
        left_untouched(&t, &old, &new, May::CopyOnly);
        assert_eq!(fs::read_to_string(new.join(crate::market::TOKEN_FILE)).unwrap(), "token", "signed out");
    }

    #[cfg(unix)]
    #[test]
    fn an_old_folder_inside_the_folder_in_use_is_never_copied_onto_it() {
        // By its real path: the old folder a link, made since, to a folder inside the one in use.
        let t = Temp::new("old-in-new");
        let new = t.0.join(ID);
        folder_in_use_dated_back(&new);
        let old = t.0.join(OLD_ID);
        std::os::unix::fs::symlink(new.join("inner"), &old).unwrap();
        left_untouched(&t, &old, &new, May::SetAside);
        left_untouched(&t, &old, &new, May::CopyOnly);
        // And by its path as given: a real folder inside the one in use.
        let t = Temp::new("old-in-new-plain");
        let new = t.0.join(ID);
        folder_in_use_dated_back(&new);
        left_untouched(&t, &new.join("inner"), &new, May::SetAside);
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_in_use_inside_the_old_folder_is_never_copied_onto() {
        // By its real path: the folder in use a link to a folder inside the old one, and the old
        // one changed since (a file dated an hour ahead).
        let t = Temp::new("new-in-old");
        let old = fill_old(&t.0);
        fs::create_dir_all(old.join("inner")).unwrap();
        fs::write(old.join("inner/data.json"), "[1]").unwrap();
        let new = t.0.join(ID);
        std::os::unix::fs::symlink(old.join("inner"), &new).unwrap();
        make_old_newer(&old);
        left_untouched(&t, &old, &new, May::SetAside);
        left_untouched(&t, &old, &new, May::CopyOnly);
        // And by its path as given: a real folder inside the old one, which a copy would have
        // copied into itself, inside the old folder.
        let t = Temp::new("new-in-old-plain");
        let old = fill_old(&t.0);
        let new = old.join("inner");
        fs::create_dir_all(&new).unwrap();
        fs::write(new.join("data.json"), "[1]").unwrap();
        make_old_newer(&old);
        left_untouched(&t, &old, &new, May::SetAside);
    }

    #[cfg(unix)]
    #[test]
    fn the_left_in_use_marker_is_refused_where_the_folders_lie_together() {
        // `mark_left` on its own, past the start's own check: it writes nothing anywhere.
        fn refused(t: &Temp, old: &Path, new: &Path, case: &str) {
            let (old_before, new_before, names) = (snapshot(old), snapshot(new), t.names());
            assert!(mark_left(old, new).is_err(), "{case}");
            assert_eq!(snapshot(old), old_before, "{case}");
            assert_eq!(snapshot(new), new_before, "{case}");
            assert_eq!(t.names(), names, "{case}");
            for dir in [old, new] {
                let stray: Vec<_> = fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).filter(|n| n.starts_with(MARKER)).collect();
                assert!(stray.is_empty(), "{case}: {stray:?}");
            }
        }
        // The old folder a link to the folder in use.
        let t = Temp::new("refuse-old-is-new");
        let new = t.0.join(ID);
        folder_in_use_dated_back(&new);
        let old = t.0.join(OLD_ID);
        std::os::unix::fs::symlink(&new, &old).unwrap();
        refused(&t, &old, &new, "old a link to new");
        // The old folder a link to a folder inside the one in use.
        let t = Temp::new("refuse-old-in-new");
        let new = t.0.join(ID);
        folder_in_use_dated_back(&new);
        let old = t.0.join(OLD_ID);
        std::os::unix::fs::symlink(new.join("inner"), &old).unwrap();
        refused(&t, &old, &new, "old a link into new");
        // The folder in use a real folder inside the old one.
        let t = Temp::new("refuse-new-in-old");
        let old = fill_old(&t.0);
        let new = old.join("inner");
        fs::create_dir_all(&new).unwrap();
        fs::write(new.join("data.json"), "[1]").unwrap();
        refused(&t, &old, &new, "new inside old");
        // The folder in use a link to the old one.
        let t = Temp::new("refuse-new-is-old");
        let old = fill_old(&t.0);
        let new = t.0.join(ID);
        std::os::unix::fs::symlink(&old, &new).unwrap();
        refused(&t, &old, &new, "new a link to old");
    }

    #[cfg(unix)]
    #[test]
    fn a_start_notes_why_a_pair_was_left_where_the_folders_lie() {
        let t = Temp::new("why-same");
        let new = t.0.join(ID);
        folder_in_use_dated_back(&new);
        let old = t.0.join(OLD_ID);
        std::os::unix::fs::symlink(&new, &old).unwrap();
        let mut why = None;
        assert_eq!(start_pair_noting(&old, &new, May::SetAside, &mut why).unwrap(), Moved::LeftInUse);
        assert_eq!(why, Some(Overlap::Same));
        // A pair apart, left in use because the folder in use is the newer: no such note, and
        // marked as before.
        let t = Temp::new("why-apart");
        let (old, new) = folder_in_use_written_since(&t);
        let mut why = None;
        assert_eq!(start_pair_noting(&old, &new, May::SetAside, &mut why).unwrap(), Moved::LeftInUseForGood);
        assert_eq!(why, None);
    }

    #[cfg(unix)]
    #[test]
    fn a_pair_apart_is_copied_and_set_aside_as_before() {
        // Two real folders side by side, the old one changed since: set aside and copied.
        let t = Temp::new("apart");
        let old = fill_old(&t.0);
        let new = t.0.join(ID);
        folder_in_use_dated_back(&new);
        make_old_newer(&old);
        assert_eq!(overlap(&old, &new), None);
        let before = snapshot(&old);
        let aside = t.0.join(format!("{ID}.before-copy-1"));
        assert_eq!(start_pair(&old, &new, May::SetAside).unwrap(), Moved::CopiedSettingAside(aside.clone()));
        assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), r#"{"a":1}"#);
        assert_eq!(fs::read_to_string(aside.join("settings.json")).unwrap(), r#"{"b":2}"#);
        assert_eq!(snapshot(&old), before);
        // Names that share a beginning aren't one inside the other.
        let t = Temp::new("apart-prefix");
        let old = fill_old(&t.0);
        let new = t.0.join(format!("{OLD_ID}x"));
        fs::create_dir_all(&new).unwrap();
        assert_eq!(overlap(&old, &new), None);
        // A missing folder in use: copied into, as before.
        assert_eq!(overlap(&old, &t.0.join(ID)), None);
        assert_eq!(start_pair(&old, &t.0.join(ID), May::SetAside).unwrap(), Moved::Copied);
    }

    #[cfg(unix)]
    #[test]
    fn a_pair_whose_real_paths_cannot_be_read_is_left_alone_and_decided_again() {
        use std::os::unix::fs::PermissionsExt;
        // Root searches every folder, so the closed one below wouldn't refuse it.
        if is_root() {
            return;
        }
        // The folder in use a link into a folder that can't be searched, the old folder changed
        // since: its real path can't be read.
        let t = Temp::new("real-unknown");
        let old = fill_old(&t.0);
        let inner = t.0.join("closed/inner");
        fs::create_dir_all(&inner).unwrap();
        fs::write(inner.join("settings.json"), r#"{"b":2}"#).unwrap();
        let new = t.0.join(ID);
        std::os::unix::fs::symlink(&inner, &new).unwrap();
        make_old_newer(&old);
        let (old_before, new_before, names) = (snapshot(&old), snapshot(&new), t.names());
        let closed = t.0.join("closed");
        let closed_before = snapshot(&closed);
        let mode = fs::metadata(&closed).unwrap().permissions().mode();
        fs::set_permissions(&closed, fs::Permissions::from_mode(0o000)).unwrap();
        let found = overlap(&old, &new);
        let mut why = None;
        let r = start_pair_noting(&old, &new, May::SetAside, &mut why);
        let r2 = start_pair(&old, &new, May::CopyOnly);
        fs::set_permissions(&closed, fs::Permissions::from_mode(mode)).unwrap();
        assert_eq!(found, Some(Overlap::Unknown));
        assert_eq!(r.unwrap(), Moved::LeftInUse);
        assert_eq!(why, Some(Overlap::Unknown));
        assert_eq!(r2.unwrap(), Moved::LeftInUse);
        assert_eq!(snapshot(&old), old_before);
        assert_eq!(snapshot(&new), new_before);
        assert_eq!(snapshot(&closed), closed_before);
        assert_eq!(t.names(), names);
        assert!(!inner.join(MARKER).exists());
        // Readable again: the next start decides from the times, as before (the link set aside,
        // where it points left alone).
        assert_eq!(overlap(&old, &new), None);
        assert_eq!(start_pair(&old, &new, May::SetAside).unwrap(), Moved::CopiedSettingAside(t.0.join(format!("{ID}.before-copy-1"))));
        assert_eq!(snapshot(&closed), closed_before);
        assert_eq!(snapshot(&old), old_before);
    }

    #[test]
    fn the_lock_files_are_outside_every_folder_moved() {
        let bases = [PathBuf::from("/base/config"), PathBuf::from("/base/data"), PathBuf::from("/base/cache")];
        let (copy, running) = lock_paths(&bases[0]);
        for lock in [&copy, &running] {
            assert_eq!(lock.parent(), Some(bases[0].as_path()), "{lock:?}");
            for (old, new) in pairs(&bases) {
                assert!(!lock.starts_with(&old) && !lock.starts_with(&new), "{lock:?} in {old:?} or {new:?}");
            }
        }
        assert_eq!(copy, bases[0].join(format!("{ID}.copy.lock")));
        assert_eq!(running, bases[0].join(format!("{ID}.lock")));
    }

    #[test]
    fn one_pair_per_base_folder() {
        let a = PathBuf::from("/base/a");
        let b = PathBuf::from("/base/b");
        let p = pairs(&[a.clone(), b.clone(), a.clone()]);
        assert_eq!(p, vec![(a.join(OLD_ID), a.join(ID)), (b.join(OLD_ID), b.join(ID))]);
    }

    #[cfg(unix)]
    #[test]
    fn a_missing_folder_in_use_whose_place_lies_inside_the_old_folder_is_never_copied_into() {
        // No new folder yet, and the old folder a link to the folder that holds the new one's
        // place: a temporary copy beside that place would land inside the old folder, and copy
        // into itself.
        for may in [May::SetAside, May::CopyOnly] {
            let t = Temp::new(if may == May::SetAside { "place-in-old" } else { "place-in-old-copy-only" });
            fs::write(t.0.join("settings.json"), r#"{"a":1}"#).unwrap();
            let old = t.0.join(OLD_ID);
            std::os::unix::fs::symlink(&t.0, &old).unwrap();
            let new = t.0.join(ID);
            let (before, names) = (snapshot(&t.0), t.names());
            let mut why = None;
            assert_eq!(start_pair_noting(&old, &new, may, &mut why).unwrap(), Moved::LeftInUse, "{may:?}");
            assert_eq!(why, Some(Overlap::Same), "{may:?}");
            assert_eq!(snapshot(&t.0), before, "{may:?}");
            assert_eq!(t.names(), names, "{may:?}");
            assert!(fs::symlink_metadata(&new).is_err(), "{may:?}");
        }
        // By its path as given: the new folder's place inside a plain old folder.
        let t = Temp::new("place-in-old-plain");
        let old = fill_old(&t.0);
        let new = old.join("inner");
        let (before, names) = (snapshot(&old), t.names());
        let mut why = None;
        assert_eq!(start_pair_noting(&old, &new, May::SetAside, &mut why).unwrap(), Moved::LeftInUse);
        assert_eq!(why, Some(Overlap::Same));
        assert_eq!(snapshot(&old), before);
        assert_eq!(t.names(), names);
    }

    #[cfg(unix)]
    #[test]
    fn a_missing_folder_in_use_beside_an_unrelated_old_folder_is_copied_into_as_before() {
        // A plain old folder: the first start copies.
        let t = Temp::new("place-apart");
        let old = fill_old(&t.0);
        let new = t.0.join(ID);
        assert_eq!(overlap(&old, &new), None);
        let mut why = None;
        assert_eq!(start_pair_noting(&old, &new, May::SetAside, &mut why).unwrap(), Moved::Copied);
        assert_eq!(why, None);
        assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), r#"{"a":1}"#);
        assert_eq!(fs::read_to_string(new.join(MARKER)).unwrap(), MARKER_TEXT);
        assert_old_unchanged(&old);
        assert_eq!(t.names(), sorted(&[OLD_ID, ID]));
        // An old folder that is a link to a folder elsewhere, beside the new one's place: copied
        // too, without the locks as well.
        let t = Temp::new("place-apart-link");
        let real = t.0.join("elsewhere");
        fs::create_dir_all(&real).unwrap();
        fs::write(real.join("settings.json"), r#"{"a":1}"#).unwrap();
        let old = t.0.join(OLD_ID);
        std::os::unix::fs::symlink(&real, &old).unwrap();
        let new = t.0.join(ID);
        assert_eq!(overlap(&old, &new), None);
        assert_eq!(start_pair(&old, &new, May::CopyOnly).unwrap(), Moved::Copied);
        assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), r#"{"a":1}"#);
        assert!(!real.join(MARKER).exists());
    }

    /// A first start (no new folder yet) whose new folder's place, `<t>/home`, can't be searched:
    /// closed while the start runs, and opened again at its `open_at`th pause (counted from 1), or
    /// once it is over. The pauses take no time. Gives the old folder, the new one, what the start
    /// did, its note and how many times it paused.
    #[cfg(unix)]
    fn first_start_in_a_closed_place(t: &Temp, open_at: Option<usize>) -> (PathBuf, PathBuf, io::Result<Moved>, Option<Overlap>, usize) {
        use std::os::unix::fs::PermissionsExt;
        let old = fill_old(&t.0);
        let home = t.0.join("home");
        fs::create_dir_all(&home).unwrap();
        let new = home.join(ID);
        fs::set_permissions(&home, fs::Permissions::from_mode(0o000)).unwrap();
        let open = |home: &Path| fs::set_permissions(home, fs::Permissions::from_mode(0o700)).unwrap();
        let mut pauses = 0;
        let mut why = None;
        let r = start_pair_pausing(&old, &new, May::SetAside, &mut why, &mut || {
            pauses += 1;
            if Some(pauses) == open_at {
                open(&home);
            }
        });
        if open_at.is_none() {
            open(&home);
        }
        (old, new, r, why, pauses)
    }

    #[cfg(unix)]
    #[test]
    fn a_real_path_that_can_be_read_again_within_the_start_is_copied_as_before() {
        // Root searches every folder, so the closed one wouldn't refuse it.
        if is_root() {
            return;
        }
        // Unreadable for a moment only: looked at again, after the first pause, and copied.
        let t = Temp::new("real-blip");
        let (old, new, r, why, pauses) = first_start_in_a_closed_place(&t, Some(1));
        assert_eq!(r.unwrap(), Moved::Copied);
        assert_eq!(pauses, 1, "looked at again once, then settled");
        assert_eq!(why, None, "a note from the first look kept");
        assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), r#"{"a":1}"#);
        assert_eq!(fs::read_to_string(new.join(MARKER)).unwrap(), MARKER_TEXT);
        assert!(!marker_says_left(&new));
        assert_old_unchanged(&old);
        assert_eq!(start_pair(&old, &new, May::SetAside).unwrap(), Moved::Skipped);
    }

    #[cfg(unix)]
    #[test]
    fn a_real_path_that_stays_unreadable_is_tried_three_times_then_left_alone() {
        if is_root() {
            return;
        }
        let t = Temp::new("real-stays");
        let (old, new, r, why, pauses) = first_start_in_a_closed_place(&t, None);
        assert_eq!(r.unwrap(), Moved::LeftInUse);
        assert_eq!(why, Some(Overlap::Unknown));
        assert_eq!(pauses, 2, "not looked at three times");
        assert_old_unchanged(&old);
        assert_eq!(t.names(), sorted(&[OLD_ID, "home"]));
        assert_eq!(fs::read_dir(t.0.join("home")).unwrap().count(), 0, "nothing written where the new folder goes");
        // Readable at the next start: copied then.
        assert_eq!(start_pair(&old, &new, May::SetAside).unwrap(), Moved::Copied);
        assert_old_unchanged(&old);
    }

    #[test]
    fn a_folder_set_aside_is_named_when_a_later_attempt_leaves_the_pair() {
        // An attempt set the new folder aside and couldn't put it back; a later one left the pair.
        let aside = PathBuf::from("/base/x.before-copy-1");
        let r = settle(Ok(Moved::LeftInUse), Some(aside));
        let said = format!("{r:?}");
        assert!(said.contains("before-copy-1"), "{said}");
        assert!(!matches!(r, Ok(Moved::LeftInUse)), "the set-aside folder dropped: {said}");
        assert_eq!(settle(Ok(Moved::LeftInUse), None).unwrap(), Moved::LeftInUse);
    }

    #[test]
    fn the_log_names_a_folder_set_aside_before_the_pair_was_left() {
        let (old, new) = (PathBuf::from("/base/dev.orbiter.app"), PathBuf::from("/base/dev.myorbiter.app"));
        let aside = PathBuf::from("/base/dev.myorbiter.app.before-copy-1");
        let r = settle(Ok(Moved::LeftInUse), Some(aside)).map_err(|e| e.to_string());
        for (why, reason) in [(Some(Overlap::Same), "same folder"), (Some(Overlap::Unknown), "couldn't be read"), (None, "written at or after")] {
            let (level, line) = outcome_line(&old, &new, &r, why).unwrap();
            assert_eq!(level, log::Level::Warn, "{line}");
            assert!(line.contains("before-copy-1") && line.contains(reason), "{line}");
            assert!(!line.contains("nothing is set aside") && !line.contains("both are left as they are"), "{line}");
        }
        // Without one, the lines as before.
        let (_, line) = outcome_line(&old, &new, &Ok(Moved::LeftInUse), Some(Overlap::Same)).unwrap();
        assert!(line.contains("nothing is set aside"), "{line}");
        assert!(outcome_line(&old, &new, &Ok(Moved::Skipped), None).is_none());
    }

    #[test]
    fn the_general_left_in_use_line_gives_only_reasons_a_start_can_have() {
        // The old folder itself, or one inside the other, gets its own line before this one.
        let (old, new) = (PathBuf::from("/base/dev.orbiter.app"), PathBuf::from("/base/dev.myorbiter.app"));
        let (level, line) = outcome_line(&old, &new, &Ok(Moved::LeftInUse), None).unwrap();
        assert_eq!(level, log::Level::Warn);
        assert!(!line.contains("the old folder itself"), "{line}");
        assert!(line.contains("a time in it can't be read") && line.contains("it is a link") && line.contains(MARKER), "{line}");
    }

    #[test]
    fn the_unreadable_line_claims_only_the_last_look() {
        // Earlier attempts can have failed otherwise (a file held open), so only the last look is
        // known to have found the real path unreadable.
        let (old, new) = (PathBuf::from("/base/dev.orbiter.app"), PathBuf::from("/base/dev.myorbiter.app"));
        let aside = PathBuf::from("/base/dev.myorbiter.app.before-copy-1");
        for r in [Ok(Moved::LeftInUse), Ok(Moved::LeftAfterSettingAside(aside))] {
            let (_, line) = outcome_line(&old, &new, &r, Some(Overlap::Unknown)).unwrap();
            assert!(!line.contains("three times") && line.contains("the last of up to three looks"), "{line}");
        }
    }

    /// Dates a folder's own modification time an hour back (what is in it left as it is).
    #[cfg(unix)]
    fn date_dir_back(dir: &Path) {
        fs::File::open(dir).unwrap().set_modified(std::time::SystemTime::now() - Duration::from_secs(3600)).unwrap();
    }

    /// The folders of one base, `<t>/home/config`, where the folder in use, `dev.myorbiter.app`, was
    /// moved to another drive, `<t>/drive/data`, and linked back (holding settings dated an hour
    /// back where `filled`, empty otherwise), and the old folder is a link made by hand to the base
    /// itself, or to the folder above it where `above`. A file in the base dated an hour ahead makes
    /// the old folder the newer by its times. Every folder's own time is dated back, so a change
    /// shows. Gives the old folder, the new one, the old folder's real path and the drive's folder.
    #[cfg(unix)]
    fn linked_in_use_beside_an_old_link_above(t: &Temp, above: bool, filled: bool) -> (PathBuf, PathBuf, PathBuf, PathBuf) {
        let home = t.0.join("home");
        let base = home.join("config");
        fs::create_dir_all(&base).unwrap();
        fs::write(base.join("other.json"), "{}").unwrap();
        date_file(&base.join("other.json"), Duration::from_secs(3600), false);
        let drive = t.0.join("drive/data");
        fs::create_dir_all(&drive).unwrap();
        if filled {
            folder_in_use_dated_back(&drive);
        }
        let new = base.join(ID);
        std::os::unix::fs::symlink(&drive, &new).unwrap();
        let old = base.join(OLD_ID);
        std::os::unix::fs::symlink(if above { &home } else { &base }, &old).unwrap();
        for dir in [&base, &home, &drive] {
            date_dir_back(dir);
        }
        let real_old = fs::canonicalize(&old).unwrap();
        (old, new, real_old, drive)
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_folder_in_use_whose_place_lies_inside_the_old_folder_is_never_copied_into() {
        // The temporary copy, the folder set aside and the renames all go beside the new folder's
        // link, in the base, which by its real path lies inside the old folder.
        for (tag, above, filled, may) in [
            ("linked-place-base", false, true, May::SetAside),
            ("linked-place-above", true, true, May::SetAside),
            ("linked-place-base-empty", false, false, May::SetAside),
            ("linked-place-above-empty", true, false, May::SetAside),
            ("linked-place-base-copy-only", false, true, May::CopyOnly),
            ("linked-place-base-empty-copy-only", false, false, May::CopyOnly),
        ] {
            let t = Temp::new(tag);
            let (old, new, real_old, drive) = linked_in_use_beside_an_old_link_above(&t, above, filled);
            let (old_before, drive_before) = (snapshot(&real_old), snapshot(&drive));
            for start in 1..=2 {
                let mut why = None;
                let mut pauses = 0;
                let r = start_pair_pausing(&old, &new, may, &mut why, &mut || pauses += 1);
                assert_eq!(snapshot(&real_old), old_before, "{tag}, start {start}: the old folder's real tree changed; the start gave {r:?}");
                assert_eq!(snapshot(&drive), drive_before, "{tag}, start {start}: the folder in use changed; the start gave {r:?}");
                assert_eq!(r.unwrap(), Moved::LeftInUse, "{tag}, start {start}");
                assert_eq!(why, Some(Overlap::Same), "{tag}, start {start}");
                assert_eq!(pauses, 0, "{tag}, start {start}: looked at again");
                assert_eq!(fs::read_link(&new).unwrap(), drive, "{tag}, start {start}: the link in use replaced");
                assert!(!drive.join(MARKER).exists() && !real_old.join(MARKER).exists(), "{tag}, start {start}");
            }
            assert_eq!(overlap(&old, &new), Some(Overlap::Same), "{tag}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_folder_in_use_beside_an_unrelated_old_folder_is_copied_as_before() {
        // The folder in use moved to another drive and linked back, the old folder a real one
        // beside it and changed since: the link is set aside as that link, the copy put in its
        // place, and nothing changes where the link points or in the old folder.
        let t = Temp::new("linked-apart");
        let base = t.0.join("home/config");
        fs::create_dir_all(&base).unwrap();
        let old = fill_old(&base);
        let drive = t.0.join("drive/data");
        folder_in_use_dated_back(&drive);
        let new = base.join(ID);
        std::os::unix::fs::symlink(&drive, &new).unwrap();
        make_old_newer(&old);
        assert_eq!(overlap(&old, &new), None);
        let (old_before, drive_before) = (snapshot(&old), snapshot(&drive));
        let mut why = None;
        let r = start_pair_pausing(&old, &new, May::SetAside, &mut why, &mut || panic!("looked at again"));
        let aside = base.join(format!("{ID}.before-copy-1"));
        assert_eq!(r.unwrap(), Moved::CopiedSettingAside(aside.clone()));
        assert_eq!(why, None);
        assert_eq!(fs::read_link(&aside).unwrap(), drive, "the link set aside as that link");
        assert!(fs::symlink_metadata(&new).unwrap().is_dir(), "a real folder now");
        assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), r#"{"a":1}"#);
        assert_eq!(snapshot(&old), old_before);
        assert_eq!(snapshot(&drive), drive_before);
        // Copied once: the next start skips it.
        assert_eq!(start_pair(&old, &new, May::SetAside).unwrap(), Moved::Skipped);
        // An old folder that is a link to a third place: the same.
        let t = Temp::new("linked-apart-both");
        let base = t.0.join("home/config");
        fs::create_dir_all(&base).unwrap();
        let real = fill_old(&t.0.join("olddrive"));
        let old = base.join(OLD_ID);
        std::os::unix::fs::symlink(&real, &old).unwrap();
        let drive = t.0.join("drive/data");
        folder_in_use_dated_back(&drive);
        let new = base.join(ID);
        std::os::unix::fs::symlink(&drive, &new).unwrap();
        make_old_newer(&real);
        assert_eq!(overlap(&old, &new), None);
        let (old_before, drive_before) = (snapshot(&real), snapshot(&drive));
        let aside = base.join(format!("{ID}.before-copy-1"));
        assert_eq!(start_pair(&old, &new, May::SetAside).unwrap(), Moved::CopiedSettingAside(aside.clone()));
        assert_eq!(fs::read_link(&aside).unwrap(), drive);
        assert!(fs::symlink_metadata(&new).unwrap().is_dir(), "a real folder now");
        assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), r#"{"a":1}"#);
        assert_eq!(snapshot(&real), old_before);
        assert_eq!(snapshot(&drive), drive_before);
    }

    /// What a start stopped mid-copy leaves beside `new`: a temporary copy and a folder set aside
    /// that still holds the sign-in, the Discord webhook and its address in the settings.
    #[cfg(unix)]
    fn leave_leftovers(new: &Path) -> (PathBuf, PathBuf) {
        let partial = beside(new, "partial-12345").unwrap();
        fs::create_dir_all(partial.join("logs")).unwrap();
        fs::write(partial.join("logs/orbiter.log"), "a line\n").unwrap();
        let aside = beside(new, "before-copy-1").unwrap();
        fs::create_dir_all(&aside).unwrap();
        fs::write(aside.join(crate::market::TOKEN_FILE), "token").unwrap();
        fs::write(aside.join(crate::DISCORD_FILE), "https://discord.com/api/webhooks/1/x").unwrap();
        fs::write(aside.join(".settings.json.123.6.tmp"), "{}").unwrap();
        fs::write(aside.join("settings.json"), r#"{"notifyOptions":{"discord":{"url":"https://discord.com/api/webhooks/1/x"}}}"#).unwrap();
        (partial, aside)
    }

    #[cfg(unix)]
    #[test]
    fn a_pair_left_where_the_folders_lie_clears_nothing_inside_the_old_folder() {
        // Leftovers from an earlier start, before the old folder was made a link to the base: by
        // its real path they lie inside the old folder, and a pair left as it is changes nothing
        // there.
        for (tag, in_use) in [("leftovers-in-old", true), ("leftovers-in-old-missing", false)] {
            let t = Temp::new(tag);
            let new = t.0.join(ID);
            if in_use {
                folder_in_use_dated_back(&new);
            }
            leave_leftovers(&new);
            let old = t.0.join(OLD_ID);
            std::os::unix::fs::symlink(&t.0, &old).unwrap();
            date_dir_back(&t.0);
            let before = snapshot(&t.0);
            let mut why = None;
            let r = start_pair_pausing(&old, &new, May::SetAside, &mut why, &mut || panic!("looked at again"));
            assert_eq!(snapshot(&t.0), before, "{tag}: the old folder's real tree changed; the start gave {r:?}");
            assert_eq!(r.unwrap(), Moved::LeftInUse, "{tag}");
            assert_eq!(why, Some(Overlap::Same), "{tag}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn leftovers_beside_a_pair_apart_are_still_cleared_by_a_start() {
        // Two real folders side by side, the folder in use written since: left for good, and what an
        // earlier start left beside it cleared as before.
        let t = Temp::new("leftovers-apart");
        let (old, new) = folder_in_use_written_since(&t);
        let (partial, aside) = leave_leftovers(&new);
        let before = snapshot(&old);
        assert_eq!(start_pair(&old, &new, May::SetAside).unwrap(), Moved::LeftInUseForGood);
        assert!(!partial.exists(), "the temporary copy left");
        for gone in [crate::market::TOKEN_FILE, crate::DISCORD_FILE, ".settings.json.123.6.tmp"] {
            assert!(!aside.join(gone).exists(), "{gone}");
        }
        let settings: serde_json::Value = serde_json::from_str(&fs::read_to_string(aside.join("settings.json")).unwrap()).unwrap();
        assert_eq!(settings["notifyOptions"]["discord"]["url"], "");
        assert_eq!(snapshot(&old), before);
        // Without the locks, nothing is cleared.
        let t = Temp::new("leftovers-apart-nolock");
        let old = fill_old(&t.0);
        let new = t.0.join(ID);
        let (partial, aside) = leave_leftovers(&new);
        assert_eq!(start_pair(&old, &new, May::CopyOnly).unwrap(), Moved::Copied);
        assert!(partial.join("logs/orbiter.log").is_file());
        assert!(aside.join(crate::market::TOKEN_FILE).is_file());
    }

    #[test]
    fn the_final_left_in_use_line_gives_only_the_reason_it_can_have() {
        // Left for good only where every time in both folders was read (`in_use_is_newer`), so an
        // unreadable time is never the reason there. The line for one decided again keeps it.
        let (old, new) = (PathBuf::from("/base/dev.orbiter.app"), PathBuf::from("/base/dev.myorbiter.app"));
        let (level, line) = outcome_line(&old, &new, &Ok(Moved::LeftInUseForGood), None).unwrap();
        assert_eq!(level, log::Level::Warn);
        assert!(line.contains("written at or after the last change") && line.contains("this is final now"), "{line}");
        assert!(!line.contains("can't all be read"), "{line}");
        let (_, line) = outcome_line(&old, &new, &Ok(Moved::LeftInUse), None).unwrap();
        assert!(line.contains("can't all be read"), "{line}");
    }

    /// A folder in use, `<base>/dev.myorbiter.app`, that is a link into `<t>/closed`, with leftovers
    /// of an earlier start beside it. Gives the new folder and the folder to close: once it can't
    /// be searched, the new folder's real path can't be read.
    #[cfg(unix)]
    fn linked_into_a_folder_to_close(t: &Temp, base: &Path) -> (PathBuf, PathBuf) {
        let closed = t.0.join("closed");
        fs::create_dir_all(closed.join("inner")).unwrap();
        fs::create_dir_all(base).unwrap();
        let new = base.join(ID);
        std::os::unix::fs::symlink(closed.join("inner"), &new).unwrap();
        leave_leftovers(&new);
        (new, closed)
    }

    /// Runs one start with both locks while `closed` can't be searched. Gives what it did, its note
    /// and what `overlap` said.
    #[cfg(unix)]
    fn start_while_closed(old: &Path, new: &Path, closed: &Path) -> (io::Result<Moved>, Option<Overlap>, Option<Overlap>) {
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(closed).unwrap().permissions();
        fs::set_permissions(closed, fs::Permissions::from_mode(0o000)).unwrap();
        let found = overlap(old, new);
        let mut why = None;
        let r = start_pair_pausing(old, new, May::SetAside, &mut why, &mut || ());
        fs::set_permissions(closed, mode).unwrap();
        (r, why, found)
    }

    #[cfg(unix)]
    #[test]
    fn a_pair_whose_real_paths_cannot_be_read_clears_nothing_beside_a_linked_old_folder() {
        // Root searches every folder, so the closed one wouldn't refuse it.
        if is_root() {
            return;
        }
        // The old folder a link to the base, so the leftovers do lie inside it, but the new folder's
        // real path can't be read, so the start can't say so.
        let t = Temp::new("unknown-old-link");
        let base = t.0.join("base");
        let (new, closed) = linked_into_a_folder_to_close(&t, &base);
        let old = base.join(OLD_ID);
        std::os::unix::fs::symlink(&base, &old).unwrap();
        date_dir_back(&base);
        let before = snapshot(&base);
        let (r, why, found) = start_while_closed(&old, &new, &closed);
        assert_eq!(found, Some(Overlap::Unknown));
        assert_eq!(snapshot(&base), before, "the old folder's real tree changed; the start gave {r:?}");
        assert_eq!(r.unwrap(), Moved::LeftInUse);
        assert_eq!(why, Some(Overlap::Unknown));
        // A link to a folder elsewhere: nothing proves the leftovers lie outside it, so they stay.
        let t = Temp::new("unknown-old-link-apart");
        let base = t.0.join("base");
        let (new, closed) = linked_into_a_folder_to_close(&t, &base);
        let real = fill_old(&t.0.join("elsewhere"));
        let old = base.join(OLD_ID);
        std::os::unix::fs::symlink(&real, &old).unwrap();
        let (before, real_before) = (snapshot(&base), snapshot(&real));
        let (r, _, found) = start_while_closed(&old, &new, &closed);
        assert_eq!(found, Some(Overlap::Unknown));
        assert_eq!(snapshot(&base), before, "the leftovers changed; the start gave {r:?}");
        assert_eq!(snapshot(&real), real_before);
        assert_eq!(r.unwrap(), Moved::LeftInUse);
    }

    /// One start on a folder in use written since, beside leftovers of earlier starts, where the
    /// old folder is a link made by hand to `target`, one of those leftovers or a folder in one.
    /// The old folder's real tree stays exactly as it was, and an unrelated leftover is cleared.
    #[cfg(unix)]
    fn old_folder_linked_to_a_leftover(tag: &str, target: &str) {
        let t = Temp::new(tag);
        let new = t.0.join(ID);
        leave_leftovers(&new);
        fs::write(t.0.join(format!("{ID}.partial-12345/settings.json")), r#"{"a":1}"#).unwrap();
        let other = beside(&new, "before-copy-2").unwrap();
        fs::create_dir_all(&other).unwrap();
        fs::write(other.join(crate::market::TOKEN_FILE), "token").unwrap();
        let stray = beside(&new, "partial-777").unwrap();
        fs::create_dir_all(&stray).unwrap();
        let old = t.0.join(OLD_ID);
        std::os::unix::fs::symlink(t.0.join(target), &old).unwrap();
        fs::create_dir_all(&new).unwrap();
        fs::write(new.join("settings.json"), r#"{"b":2}"#).unwrap();
        date_file(&new.join("settings.json"), Duration::from_secs(3600), false);
        let real_old = fs::canonicalize(&old).unwrap();
        assert_eq!(overlap(&old, &new), None, "{tag}");
        let before = snapshot(&real_old);
        let r = start_pair(&old, &new, May::SetAside);
        assert!(real_old.is_dir(), "{tag}: the old folder's real folder is gone; the start gave {r:?}");
        assert_eq!(snapshot(&real_old), before, "{tag}: the old folder's real tree changed; the start gave {r:?}");
        assert_eq!(r.unwrap(), Moved::LeftInUseForGood, "{tag}");
        assert!(!other.join(crate::market::TOKEN_FILE).exists(), "{tag}: an unrelated folder set aside kept its sign-in");
        assert!(!stray.exists(), "{tag}: an unrelated temporary copy left");
    }

    #[cfg(unix)]
    #[test]
    fn an_old_folder_that_is_a_link_to_a_folder_set_aside_keeps_all_it_holds() {
        old_folder_linked_to_a_leftover("old-is-aside", &format!("{ID}.before-copy-1"));
    }

    #[cfg(unix)]
    #[test]
    fn an_old_folder_that_is_a_link_to_a_temporary_copy_keeps_all_it_holds() {
        old_folder_linked_to_a_leftover("old-is-partial", &format!("{ID}.partial-12345"));
    }

    #[cfg(unix)]
    #[test]
    fn an_old_folder_that_is_a_link_into_a_temporary_copy_keeps_all_it_holds() {
        old_folder_linked_to_a_leftover("old-in-partial", &format!("{ID}.partial-12345/logs"));
    }

    #[cfg(unix)]
    #[test]
    fn a_leftover_that_is_a_link_is_left_alone() {
        // Starts leave real folders only, so a link under such a name was made by hand.
        let t = Temp::new("leftover-link");
        let (old, new) = folder_in_use_written_since(&t);
        let elsewhere = t.0.join("elsewhere");
        fs::create_dir_all(&elsewhere).unwrap();
        fs::write(elsewhere.join(crate::market::TOKEN_FILE), "token").unwrap();
        let links = [beside(&new, "partial-777").unwrap(), beside(&new, "before-copy-1").unwrap()];
        for link in &links {
            std::os::unix::fs::symlink(&elsewhere, link).unwrap();
        }
        let before = snapshot(&elsewhere);
        assert_eq!(start_pair(&old, &new, May::SetAside).unwrap(), Moved::LeftInUseForGood);
        assert_eq!(snapshot(&elsewhere), before);
        for link in &links {
            assert!(fs::symlink_metadata(link).is_ok_and(|m| m.file_type().is_symlink()), "{link:?} removed");
        }
    }

    /// One start whose temporary copy's usual name is taken by the old folder's real folder: an
    /// earlier start with the same process id left it, and the old folder is a link to it.
    #[cfg(unix)]
    fn old_folder_under_this_starts_temporary_name(tag: &str, may: May) {
        let t = Temp::new(tag);
        let new = t.0.join(ID);
        let taken = beside(&new, &format!("partial-{}", std::process::id())).unwrap();
        fs::create_dir_all(&taken).unwrap();
        fs::write(taken.join("settings.json"), r#"{"a":1}"#).unwrap();
        let old = t.0.join(OLD_ID);
        std::os::unix::fs::symlink(&taken, &old).unwrap();
        let before = snapshot(&taken);
        let mut why = None;
        let r = start_pair_pausing(&old, &new, may, &mut why, &mut || ());
        assert!(taken.is_dir(), "{tag}: the old folder's real folder is gone; the start gave {r:?}");
        assert_eq!(snapshot(&taken), before, "{tag}: the old folder's real tree changed; the start gave {r:?}");
        // Copied under another temporary name, none of it left.
        assert_eq!(r.unwrap(), Moved::Copied, "{tag}");
        assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), r#"{"a":1}"#);
        assert_eq!(t.names(), sorted(&[OLD_ID, ID, &format!("{ID}.partial-{}", std::process::id())]), "{tag}");
    }

    #[cfg(unix)]
    #[test]
    fn a_copy_never_removes_an_old_folder_under_its_own_temporary_name() {
        old_folder_under_this_starts_temporary_name("own-name-copy-only", May::CopyOnly);
    }

    #[cfg(unix)]
    #[test]
    fn a_start_with_both_locks_never_removes_an_old_folder_under_its_own_temporary_name() {
        old_folder_under_this_starts_temporary_name("own-name", May::SetAside);
    }

    /// One start on a pair whose new folder's real path can't be read, beside an old folder that is
    /// a real one (`filled`) or isn't there: the leftovers can't lie inside it, so they are cleared,
    /// and nothing else changes.
    #[cfg(unix)]
    fn leftovers_cleared_though_unreadable(tag: &str, filled: bool, outcome: Moved) {
        // Root searches every folder, so the closed one wouldn't refuse it.
        if is_root() {
            return;
        }
        let t = Temp::new(tag);
        let base = t.0.join("base");
        let (new, closed) = linked_into_a_folder_to_close(&t, &base);
        let old = base.join(OLD_ID);
        if filled {
            fill_old(&base);
        }
        let (partial, aside) = (beside(&new, "partial-12345").unwrap(), beside(&new, "before-copy-1").unwrap());
        let before = filled.then(|| snapshot(&old));
        let closed_before = snapshot(&closed);
        let (r, _, found) = start_while_closed(&old, &new, &closed);
        assert_eq!(found, Some(Overlap::Unknown), "{tag}");
        assert_eq!(filled.then(|| snapshot(&old)), before, "{tag}: the old folder changed");
        assert_eq!(snapshot(&closed), closed_before, "{tag}: the folder in use changed");
        assert_eq!(r.unwrap(), outcome, "{tag}");
        assert!(!partial.exists(), "{tag}: the temporary copy left");
        for gone in [crate::market::TOKEN_FILE, crate::DISCORD_FILE, ".settings.json.123.6.tmp"] {
            assert!(!aside.join(gone).exists(), "{tag}: {gone} left");
        }
        assert!(!fs::read_to_string(aside.join("settings.json")).unwrap().contains("webhooks"), "{tag}");
    }

    #[cfg(unix)]
    #[test]
    fn unreadable_real_paths_still_clear_leftovers_beside_a_real_old_folder() {
        leftovers_cleared_though_unreadable("unknown-old-real", true, Moved::LeftInUse);
    }

    #[cfg(unix)]
    #[test]
    fn unreadable_real_paths_still_clear_leftovers_where_there_is_no_old_folder() {
        leftovers_cleared_though_unreadable("unknown-old-missing", false, Moved::Skipped);
    }

    #[cfg(unix)]
    #[test]
    fn an_empty_new_folder_that_is_a_link_is_not_copied_into() {
        // Moved to another drive before anything was in it, and linked back. A copy there couldn't
        // take its place in one rename, so the start fails with nothing changed anywhere.
        for (tag, may) in [("empty-link", May::SetAside), ("empty-link-copy-only", May::CopyOnly)] {
            let t = Temp::new(tag);
            let base = t.0.join("base");
            let old = fill_old(&base);
            let drive = t.0.join("drive/data");
            fs::create_dir_all(&drive).unwrap();
            let new = base.join(ID);
            std::os::unix::fs::symlink(&drive, &new).unwrap();
            let (old_before, drive_before) = (snapshot(&old), snapshot(&t.0.join("drive")));
            let mut pauses = 0;
            let mut why = None;
            let r = start_pair_pausing(&old, &new, may, &mut why, &mut || pauses += 1);
            assert!(r.is_err(), "{tag}: {r:?}");
            assert_eq!((why, pauses), (None, 2), "{tag}");
            assert_eq!(snapshot(&old), old_before, "{tag}");
            assert_eq!(snapshot(&t.0.join("drive")), drive_before, "{tag}");
            assert_eq!(fs::read_link(&new).unwrap(), drive, "{tag}: the link replaced");
            let mut names: Vec<_> = fs::read_dir(&base).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
            names.sort();
            assert_eq!(names, sorted(&[OLD_ID, ID]), "{tag}: something left beside them");
            // With the link taken away, the next start copies.
            fs::remove_file(&new).unwrap();
            assert_eq!(start_pair(&old, &new, may).unwrap(), Moved::Copied, "{tag}");
            assert_eq!(snapshot(&old), old_before, "{tag}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn unreadable_real_paths_clear_nothing_beside_a_new_folder_elsewhere_than_the_old_one() {
        // Root searches every folder, so the closed one wouldn't refuse it.
        if is_root() {
            return;
        }
        // A real old folder, but the new folder's parent is a link into it, so the leftovers beside
        // the new folder do lie inside the old one: only one in the same parent proves they don't.
        let t = Temp::new("unknown-other-parent");
        let old = fill_old(&t.0);
        fs::create_dir_all(old.join("inner")).unwrap();
        let link = t.0.join("link");
        std::os::unix::fs::symlink(old.join("inner"), &link).unwrap();
        let (new, closed) = linked_into_a_folder_to_close(&t, &link);
        let before = snapshot(&old);
        let (r, _, found) = start_while_closed(&old, &new, &closed);
        assert_eq!(found, Some(Overlap::Unknown));
        assert_eq!(snapshot(&old), before, "the old folder's real tree changed; the start gave {r:?}");
        assert_eq!(r.unwrap(), Moved::LeftInUse);
    }
}
