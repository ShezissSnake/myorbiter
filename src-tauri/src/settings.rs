//! The player's settings file, `settings.json` in MyOrbiter's config folder: reading it as the
//! page starts (`load_settings`, which moves a damaged one aside and names it), saving it
//! (`save_settings`, through `SaveGate`, which drops a save from a page that has since reloaded
//! or one that lost the race to a newer save), and reading TennoScope's data folder from it
//! (`saved_data_dir`). The settings are opaque JSON here: the only field read by name is
//! `dataDir`. The file is written and renamed by the shared helpers in `lib.rs`
//! (`write_atomic`, `rename_replacing`).

use crate::{data_dir, rename_replacing, write_atomic};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex, PoisonError};
use std::time::{Duration, Instant, UNIX_EPOCH};
use tauri::Manager;

fn settings_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("settings.json"))
}

/// The settings as saved, and the page token the page sends back with each save (see `SaveGate`).
#[derive(serde::Serialize)]
pub struct LoadedSettings {
    settings: Value,
    page: u64,
    /// There was no settings file: a new install.
    fresh: bool,
    /// The name a damaged settings file was moved aside under at this start
    /// (`settings.json.broken-<seconds>`, beside where it was), for the page to tell the player.
    /// The name only: the page is never given the folder's path.
    #[serde(rename = "movedAside")]
    moved_aside: Option<String>,
}

/// One token per process: the window's page calls this once as it starts (`loadSettings` in
/// backend.ts, from App.svelte), and each call makes saves with an older token fail. A second
/// caller would stop the first page saving; tests/settingsToken.test.ts fails if one appears.
#[tauri::command(async)]
pub fn load_settings(app: tauri::AppHandle) -> Result<LoadedSettings, String> {
    let path = settings_path(&app)?;
    // Read under the save lock: a save from the page before is either on disk by now or dropped.
    let mut gate = SETTINGS_GATE.lock().unwrap_or_else(|e| e.into_inner());
    let page = gate.page_loaded();
    let SettingsRead { settings, fresh, moved_aside } = read_settings(&path)?;
    Ok(LoadedSettings { settings, page, fresh, moved_aside })
}

/// What `read_settings` found.
struct SettingsRead {
    /// The settings as saved; null when there were none to read.
    settings: Value,
    /// There was no file at all: a new install.
    fresh: bool,
    /// The file was damaged and is now kept under this name, in the same folder.
    moved_aside: Option<String>,
}

/// The settings, whether there was no file at all, and the name a damaged one was moved aside under.
fn read_settings(path: &Path) -> Result<SettingsRead, String> {
    // No file yet: a first run. Any other failure (a file held by an antivirus or a backup, no
    // permission) is an error, so the page doesn't start from defaults and save them over it.
    let bytes = match fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(SettingsRead { settings: Value::Null, fresh: true, moved_aside: None }),
        // The file's name only: the page shows this error, and the folder holds the user's name.
        Err(e) => return Err(format!("couldn't read {}: {e}", file_name_of(path))),
    };
    let why = match serde_json::from_slice::<Value>(&bytes) {
        Ok(settings) if settings.is_object() => return Ok(SettingsRead { settings, fresh: false, moved_aside: None }),
        // JSON, but not a settings object (a number, a list, text, null): as damaged as one cut short.
        Ok(_) => "it holds no settings object".to_string(),
        Err(why) => why.to_string(),
    };
    // Keep a damaged file (floors, sales...) instead of letting the defaults overwrite it.
    // If it can't be moved aside (held by an antivirus or a backup), say so: starting from
    // the defaults would save them over the only copy.
    let stamp = std::time::SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let aside = path.with_extension(format!("json.broken-{stamp}"));
    rename_replacing(path, &aside).map_err(|e| format!("{} is damaged and couldn't be moved aside: {e}", file_name_of(path)))?;
    let name = file_name_of(&aside);
    log::warn!(target: "myorbiter::settings", "{}", moved_aside_line(&name, &why));
    Ok(SettingsRead { settings: Value::Null, fresh: false, moved_aside: Some(name) })
}

/// A file's name without its folder, for words the page shows.
fn file_name_of(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

/// The log's line for a damaged settings file moved aside: its new name only, never the folder.
/// `why` is the JSON reader's reason (where the file stops making sense, no part of the file), or
/// that it holds no settings object.
fn moved_aside_line(name: &str, why: &str) -> String {
    format!("the saved settings couldn't be read ({why}), so MyOrbiter started with the usual settings; the old file is kept as {name} in the settings folder, and nothing is read back from it")
}

/// TennoScope's data folder as the saved settings name it (`dataDir`; its default when they name
/// none), checked as a path the page sent is (`data_dir`). Read only: a damaged settings file is an
/// error here, not moved aside (`read_settings` does that, once, as the page starts).
pub fn saved_data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let bytes = saved_settings_bytes(&settings_path(app)?)?;
    data_dir(settings_data_dir(bytes.as_deref())?)
}

/// The saved settings' bytes, or None when there is no file. The error names the file without its
/// folder (which holds the user's name): the page shows it, in a button's tooltip.
fn saved_settings_bytes(path: &Path) -> Result<Option<Vec<u8>>, String> {
    match fs::read(path) {
        Ok(b) => Ok(Some(b)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("couldn't read {}: {e}", file_name_of(path))),
    }
}

/// `dataDir` from the saved settings' bytes (none saved: None).
pub fn settings_data_dir(bytes: Option<&[u8]>) -> Result<Option<String>, String> {
    let Some(bytes) = bytes else { return Ok(None) };
    let settings: Value = serde_json::from_slice(bytes).map_err(|_| "MyOrbiter's saved settings can't be read".to_string())?;
    Ok(settings.get("dataDir").and_then(Value::as_str).map(str::to_owned))
}

/// Which saves may be written. Each page load (the first, or a reload) gets a new page token from
/// `load_settings`, and the page numbers its saves from 1 within it. A save from an older page is
/// dropped: the page loaded since has the settings as they were on disk, and its own saves follow.
/// Within a page, a save that lost the race to a newer one is dropped instead of overwriting it.
#[derive(Debug, Default)]
struct SaveGate {
    /// The page that loaded last.
    page: u64,
    /// The newest save written: (page, number).
    written: (u64, u64),
}

impl SaveGate {
    const fn new() -> Self {
        SaveGate { page: 0, written: (0, 0) }
    }

    /// A page loaded the settings: its token.
    fn page_loaded(&mut self) -> u64 {
        self.page += 1;
        self.page
    }

    /// Whether save `rev` from page `page` may be written: Ok(false) for one that lost the race to
    /// a newer save of the same page, an error for a page that isn't the one loaded last (a token
    /// no load handed out, or a page that has since reloaded), so a page still open says so.
    fn may_write(&self, page: u64, rev: u64) -> Result<bool, String> {
        if page == 0 {
            return Err("the settings weren't loaded, so they aren't saved; restart MyOrbiter".into());
        }
        if page != self.page {
            return Err("the settings were loaded again since this page loaded them; restart MyOrbiter to save".into());
        }
        Ok(page > self.written.0 || rev >= self.written.1)
    }

    fn wrote(&mut self, page: u64, rev: u64) {
        self.written = (page, rev);
    }
}

static SETTINGS_GATE: Mutex<SaveGate> = Mutex::new(SaveGate::new());

/// The saves handed to the app and not yet on disk (or failed). They are written on threads that
/// Tauri doesn't wait for as it exits, so each way out does (`finish_writing`).
struct Underway {
    saves: Mutex<usize>,
    none: Condvar,
}

/// One save under way, until it is dropped, however the save ends.
struct Writing<'a>(&'a Underway);

impl Underway {
    const fn new() -> Self {
        Underway { saves: Mutex::new(0), none: Condvar::new() }
    }

    fn begin(&self) -> Writing<'_> {
        *self.saves.lock().unwrap_or_else(PoisonError::into_inner) += 1;
        Writing(self)
    }

    /// Waits until no save is under way, or `until`: whether none is.
    fn wait(&self, until: Instant) -> bool {
        let saves = self.saves.lock().unwrap_or_else(PoisonError::into_inner);
        let left = until.saturating_duration_since(Instant::now());
        let (saves, _) = self.none.wait_timeout_while(saves, left, |n| *n > 0).unwrap_or_else(PoisonError::into_inner);
        *saves == 0
    }
}

impl Drop for Writing<'_> {
    fn drop(&mut self) {
        *self.0.saves.lock().unwrap_or_else(PoisonError::into_inner) -= 1;
        self.0.none.notify_all();
    }
}

static UNDERWAY: Underway = Underway::new();

/// The longest leaving waits for a save under way, counted from when it began: longer than
/// `rename_replacing` keeps trying on Windows (about 1.5 s).
pub const WRITE_GRACE: Duration = Duration::from_secs(2);

/// Before the process ends: waits for the settings saves under way, no later than `until`. Returns
/// at once when there are none.
pub fn finish_writing(until: Instant) {
    if !UNDERWAY.wait(until) {
        log::warn!(target: "myorbiter::settings", "a settings save was still being written as MyOrbiter closed; its changes may be missing at the next start");
    }
}

/// Written whole to a temp file, flushed to disk and renamed (see `write_atomic`), so a crash
/// never leaves half a settings file. The flush waits on the disk, so not on the main thread.
/// `page` is the token `load_settings` gave the page; `rev` numbers the page's saves, since async
/// commands can start out of order.
#[tauri::command]
pub async fn save_settings(app: tauri::AppHandle, settings: Value, page: u64, rev: u64) -> Result<(), String> {
    let writing = UNDERWAY.begin();
    tauri::async_runtime::spawn_blocking(move || {
        let _writing = writing;
        let path = settings_path(&app)?;
        let text = serde_json::to_vec_pretty(&settings).map_err(|e| e.to_string())?;
        let mut gate = SETTINGS_GATE.lock().unwrap_or_else(|e| e.into_inner());
        if !gate.may_write(page, rev)? {
            return Ok(());
        }
        // Only you need to read it.
        write_atomic(&path, &text, true).map_err(|e| {
            log::error!(target: "myorbiter::settings", "saving settings to {} failed: {e}", path.display());
            e.to_string()
        })?;
        gate.wrote(page, rev);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::applog;

    #[test]
    fn closing_waits_for_a_save_being_written_but_not_for_ever() {
        static SAVES: Underway = Underway::new();
        let soon = || Instant::now() + Duration::from_secs(30);
        assert!(SAVES.wait(Instant::now()), "none under way: nothing to wait for");

        // A slow save: on disk by the time the wait is over.
        let dir = std::env::temp_dir().join(format!("myorbiter-underway-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let path = dir.join("settings.json");
        let (writing, to) = (SAVES.begin(), path.clone());
        let slow = std::thread::spawn(move || {
            let _writing = writing;
            std::thread::sleep(Duration::from_millis(200));
            write_atomic(&to, b"{}", true).unwrap();
        });
        assert!(SAVES.wait(soon()));
        assert_eq!(fs::read(&path).ok().as_deref(), Some(&b"{}"[..]), "waited for");
        slow.join().unwrap();
        let _ = fs::remove_dir_all(&dir);

        // Two at once: both are waited for. One that panics counts as over.
        let (first, second) = (SAVES.begin(), SAVES.begin());
        drop(first);
        let from = Instant::now();
        assert!(!SAVES.wait(from + Duration::from_millis(50)), "one is still under way");
        assert!(from.elapsed() >= Duration::from_millis(50));
        let broken = std::thread::spawn(move || {
            let _writing = second;
            panic!("an example failure");
        });
        assert!(SAVES.wait(soon()));
        assert!(broken.join().is_err());
    }

    /// The page's `wholeText` (backend.ts, joinSettings) is there because of this: Tauri reads a
    /// command's arguments with this same call, so one such text would refuse the whole save.
    #[test]
    fn half_an_emoji_in_a_text_is_refused_by_the_json_reader() {
        assert!(serde_json::from_slice::<Value>(br#"{"settings":{"title":"Example \ud83d"}}"#).is_err());
        assert!(serde_json::from_slice::<Value>(br#"{"settings":{"title":"Example \ude00"}}"#).is_err());
        assert!(serde_json::from_slice::<Value>("{\"title\":\"Example \u{1F600}\"}".as_bytes()).is_ok());
    }

    #[test]
    fn a_damaged_settings_file_is_moved_aside_named_and_logged_by_its_name_alone() {
        let dir = std::env::temp_dir().join(format!("myorbiter-settings-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.json");
        let names = || {
            let mut n: Vec<String> = fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
            n.sort();
            n
        };

        // No file: a new install, nothing moved.
        let read = read_settings(&path).unwrap();
        assert_eq!((read.settings.clone(), read.fresh, read.moved_aside.clone()), (Value::Null, true, None));

        // A readable file: read as before, left where it is, nothing named.
        let saved = br#"{"tab":"sales","updates":{"channel":"beta"}}"#;
        fs::write(&path, saved).unwrap();
        let read = read_settings(&path).unwrap();
        assert_eq!((read.settings.clone(), read.fresh, read.moved_aside.clone()), (serde_json::json!({"tab": "sales", "updates": {"channel": "beta"}}), false, None));
        assert_eq!(names(), ["settings.json"]);
        assert_eq!(fs::read(&path).unwrap(), saved);

        // A damaged file (cut short, or emptied): moved aside whole, and its new name given.
        for damaged in [&b"{\"tab\":\"sal"[..], b""] {
            fs::write(&path, damaged).unwrap();
            let read = read_settings(&path).unwrap();
            assert_eq!((read.settings.clone(), read.fresh), (Value::Null, false));
            let name = read.moved_aside.clone().expect("the moved file is named");
            let stamp = name.strip_prefix("settings.json.broken-").expect(&name);
            assert!(!stamp.is_empty() && stamp.bytes().all(|b| b.is_ascii_digit()), "{name}");
            assert!(!path.exists(), "moved, not copied");
            assert_eq!(fs::read(dir.join(&name)).unwrap(), damaged, "kept whole");
            // The log line: the name alone, never the folder; the log's redaction leaves it whole.
            let line = moved_aside_line(&name, "EOF while parsing a string at line 1 column 11");
            assert!(line.contains(&name), "{line}");
            assert!(!line.contains('/') && !line.contains('\\') && !line.contains(&*dir.to_string_lossy()), "{line}");
            assert_eq!(applog::redact(&line), line);
            fs::remove_file(dir.join(&name)).unwrap();
        }
        fs::remove_dir_all(&dir).unwrap();
    }

    /// JSON that isn't a settings object (made by hand) was read as nothing and saved over at the
    /// first save, without a word: now it is a damaged file like any other.
    #[test]
    fn a_settings_file_of_json_that_is_no_settings_object_is_moved_aside_and_named() {
        let dir = std::env::temp_dir().join(format!("myorbiter-settings-other-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.json");
        for other in [&b"5"[..], b"[]", b"[{\"tab\":\"sales\"}]", b"\"settings\"", b"null", b"true", b" {} "] {
            fs::write(&path, other).unwrap();
            let read = read_settings(&path).unwrap();
            if other == b" {} " {
                // An empty object is a settings object: read as before, left in place.
                assert_eq!((read.settings.clone(), read.moved_aside.clone()), (serde_json::json!({}), None));
                assert_eq!(fs::read(&path).unwrap(), other);
                continue;
            }
            let shown = String::from_utf8_lossy(other);
            assert_eq!((read.settings.clone(), read.fresh), (Value::Null, false), "{shown}");
            let name = read.moved_aside.clone().unwrap_or_else(|| panic!("{shown}: moved aside and named"));
            assert!(name.starts_with("settings.json.broken-"), "{name}");
            assert!(!path.exists(), "{shown}: moved, so nothing is saved over it");
            assert_eq!(fs::read(dir.join(&name)).unwrap(), other, "kept whole");
            fs::remove_file(dir.join(&name)).unwrap();
        }
        fs::remove_dir_all(&dir).unwrap();
    }

    /// The page shows these errors in a banner and its tooltip: the file's name, never the folder
    /// (which holds the user's name), as the log line after a damaged file does.
    #[test]
    fn a_settings_file_that_cannot_be_read_or_moved_aside_is_named_without_its_folder() {
        let dir = std::env::temp_dir().join(format!("myorbiter-settings-held-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.json");
        let folder = dir.to_string_lossy().into_owned();
        let no_folder = |e: &str| {
            assert!(e.contains("settings.json"), "{e}");
            assert!(!e.contains(&*folder) && !e.contains('/') && !e.contains('\\'), "{e}");
        };

        // Can't be read: here a folder stands where the file goes.
        fs::create_dir(&path).unwrap();
        let e = read_settings(&path).err().expect("a folder can't be read as the settings");
        assert!(e.starts_with("couldn't read settings.json: "), "{e}");
        no_folder(&e);
        // TennoScope's log folder, opened from Settings, reads the same file: its error too.
        let e = saved_settings_bytes(&path).err().expect("a folder can't be read as the settings");
        assert!(e.starts_with("couldn't read settings.json: "), "{e}");
        no_folder(&e);
        fs::remove_dir(&path).unwrap();
        assert_eq!(saved_settings_bytes(&path), Ok(None), "no file: none saved");
        fs::write(&path, b"{\"dataDir\":\"\"}").unwrap();
        assert_eq!(saved_settings_bytes(&path), Ok(Some(b"{\"dataDir\":\"\"}".to_vec())));
        fs::remove_file(&path).unwrap();

        // Damaged, and can't be moved aside: here a folder that lets nothing be renamed in it.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::write(&path, b"{\"tab\":\"sal").unwrap();
            fs::set_permissions(&dir, fs::Permissions::from_mode(0o555)).unwrap();
            let read = read_settings(&path);
            fs::set_permissions(&dir, fs::Permissions::from_mode(0o755)).unwrap();
            // A user who may rename anyway (root) moves it: nothing to check then.
            if let Err(e) = read {
                assert!(e.starts_with("settings.json is damaged and couldn't be moved aside: "), "{e}");
                no_folder(&e);
                assert!(path.exists(), "left where it was");
            }
        }
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_reload_s_saves_are_written_and_the_old_page_s_late_save_is_dropped() {
        let mut gate = SaveGate::new();
        let old = gate.page_loaded();
        for rev in 1..=5 {
            assert_eq!(gate.may_write(old, rev), Ok(true));
            gate.wrote(old, rev);
        }
        // The page reloads: its saves start again at 1, below the old page's 5, and still go in.
        let new = gate.page_loaded();
        assert!(new > old);
        // A save the old page sent just before the reload, arriving after the new page loaded: the
        // new page didn't read it, so it's refused rather than written under the new page's feet.
        assert!(gate.may_write(old, 6).is_err());
        assert_eq!(gate.may_write(new, 1), Ok(true));
        gate.wrote(new, 1);
        assert!(gate.may_write(old, 7).is_err());
        assert_eq!(gate.may_write(new, 2), Ok(true));
    }

    #[test]
    fn within_a_page_an_older_save_never_overwrites_a_newer_one() {
        let mut gate = SaveGate::new();
        let page = gate.page_loaded();
        gate.wrote(page, 3);
        assert_eq!(gate.may_write(page, 2), Ok(false));
        // The same number again (a save tried twice) still goes in.
        assert_eq!(gate.may_write(page, 3), Ok(true));
        assert_eq!(gate.may_write(page, 4), Ok(true));
    }

    #[test]
    fn a_save_without_a_page_that_loaded_is_refused() {
        let mut gate = SaveGate::new();
        // Nothing loaded yet: no token is good.
        assert_eq!(gate.may_write(0, 1), Err("the settings weren't loaded, so they aren't saved; restart MyOrbiter".into()));
        assert!(gate.may_write(1, 1).is_err());
        let page = gate.page_loaded();
        // A token no load handed out.
        assert!(gate.may_write(page + 1, 1).is_err());
        assert_eq!(gate.may_write(page, 1), Ok(true));
    }
}
