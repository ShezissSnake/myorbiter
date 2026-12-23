//! Pictures of reward card titles that read poorly, kept on this machine while orbiter's developer
//! option "Keep pictures of reward cards that read poorly" is on (orbiter's change).
//!
//! What is kept is the crop the reader handed to Tesseract: one card's title band, thresholded and
//! enlarged, never the whole screen (which shows other players' names). Each picture goes into
//! `reward-cards` under TennoScope's data folder, named by its UTC time, card count and slot, with
//! a text file beside it saying what was read. Nothing here is sent anywhere.
//!
//! orbiter's switch comes in its overlay settings file (`keepCardPictures`). A missing file or key
//! is not the switch turned off: the runtime folder is empty after each login, and TennoScope can
//! start before orbiter writes it. Then nothing new is kept and nothing is removed. An explicit
//! `false` removes every kept picture, at start and within a few seconds while TennoScope runs.

use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::{Duration, SystemTime},
};

/// The subfolder of TennoScope's data folder the pictures go in.
pub const FOLDER: &str = "reward-cards";
/// The key in orbiter's overlay settings file.
pub const SWITCH_KEY: &str = "keepCardPictures";
/// At most this many pictures; the oldest go first.
pub const MAX_KEPT: usize = 200;
/// Pictures older than this are removed at start and whenever a new one is kept.
pub const MAX_AGE: Duration = Duration::from_secs(7 * 24 * 60 * 60);
/// The same read (card count, slot and raw text) is kept once in this time. The screen is read
/// every 400ms while it is up and several layouts are tried per read, so one poorly read card
/// would otherwise fill the folder with copies of itself.
pub const REPEAT_WINDOW: Duration = Duration::from_secs(10 * 60);

static FOLDER_PATH: OnceLock<PathBuf> = OnceLock::new();
static KEEPER: Mutex<Keeper> = Mutex::new(Keeper { recent: Vec::new() });

/// One read of one card title, as the text file beside its picture describes it.
pub struct CardRead<'a> {
    pub text: &'a str,
    pub matched: Option<(&'a str, f32)>,
    pub cards: usize,
    pub slot: usize,
    pub screen: (u32, u32),
}

/// orbiter's switch, as the program this runs in reports it (`host`): `Some(true)` on,
/// `Some(false)` off, `None` when orbiter has said nothing.
pub fn switch() -> Option<bool> {
    crate::host::keep_card_pictures()
}

/// The switch in orbiter's overlay settings as read from its file.
pub fn switch_in(prefs: Option<&serde_json::Value>) -> Option<bool> {
    prefs?.get(SWITCH_KEY)?.as_bool()
}

/// Set once at start from TennoScope's data folder, then tidied: emptied when orbiter's switch is
/// off, otherwise rid of pictures older than [`MAX_AGE`].
///
/// `app_data` must be the program's own data folder: the pictures live in its [`FOLDER`]
/// subfolder, which this may remove whole. Only the first call's folder is remembered.
pub fn start(app_data: &Path) {
    let folder = app_data.join(FOLDER);
    let _ = FOLDER_PATH.set(folder.clone());
    follow(&folder, switch(), SystemTime::now());
}

/// What the switch asks of the folder now: emptied when it is off, tidied otherwise.
fn follow(folder: &Path, switch: Option<bool>, now: SystemTime) {
    if switch == Some(false) {
        empty(folder);
    } else {
        tidy(folder, now);
    }
}

/// Called every few seconds: a switch turned off empties the folder, and otherwise pictures past
/// [`MAX_AGE`] go, so none outlives it in a TennoScope left running.
pub fn follow_switch() {
    if let Some(folder) = FOLDER_PATH.get() {
        follow(folder, switch(), SystemTime::now());
    }
}

/// Whether anything, a symlink (dangling or not) included, is at `path`. A link is never
/// followed: `exists` would call a dangling one free, and a write would then go through it.
fn taken(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok()
}

/// Keeps `crop` for `read` when orbiter's switch is on. Returns the kept picture, or `None` with
/// `crop` left where it was.
pub fn keep_if_on(crop: &Path, read: &CardRead<'_>) -> Option<PathBuf> {
    if switch() != Some(true) {
        return None;
    }
    let folder = FOLDER_PATH.get()?;
    KEEPER
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
        .keep(folder, crop, read, SystemTime::now())
}

/// Removes the folder and everything in it.
pub(crate) fn empty(folder: &Path) {
    if folder.exists() {
        match fs::remove_dir_all(folder) {
            Ok(()) => log::info!("reward cards: the kept pictures were removed (switch off)"),
            Err(error) => log::warn!("reward cards: could not remove the kept pictures ({error})"),
        }
    }
}

/// The reads kept lately, so that a repeat is not kept again.
#[derive(Default)]
pub struct Keeper {
    recent: Vec<(String, SystemTime)>,
}

impl Keeper {
    /// Moves `crop` into `folder` with its text file, then tidies the folder. Held under one lock
    /// by the caller, so two readers never prune or name at once.
    pub fn keep(
        &mut self,
        folder: &Path,
        crop: &Path,
        read: &CardRead<'_>,
        now: SystemTime,
    ) -> Option<PathBuf> {
        let key = format!("{}|{}|{}", read.cards, read.slot, read.text);
        self.recent
            .retain(|(_, at)| now.duration_since(*at).is_ok_and(|age| age < REPEAT_WINDOW));
        if self.recent.iter().any(|(seen, _)| *seen == key) {
            return None;
        }
        make_private(folder).ok()?;
        let stamp = stamp(now);
        let mut stem = format!("{stamp}-c{}-s{}", read.cards, read.slot);
        let mut again = 1;
        while taken(&folder.join(format!("{stem}.png"))) || taken(&folder.join(format!("{stem}.txt")))
        {
            again += 1;
            stem = format!("{stamp}-c{}-s{}-{again}", read.cards, read.slot);
        }
        let picture = folder.join(format!("{stem}.png"));
        // The crop is in the temp folder, which may be another file system: copy when a rename
        // cannot cross.
        if fs::rename(crop, &picture).is_err() {
            fs::copy(crop, &picture).ok()?;
            let _ = fs::remove_file(crop);
        }
        if fs::write(folder.join(format!("{stem}.txt")), describe(read, &stamp)).is_err() {
            let _ = fs::remove_file(&picture);
            return None;
        }
        self.recent.push((key, now));
        tidy(folder, now);
        Some(picture)
    }
}

/// The text file beside a picture: one `key: value` line each, the texts as JSON strings so that
/// a raw read's line breaks stay on one line.
pub fn describe(read: &CardRead<'_>, stamp: &str) -> String {
    let quoted = |text: &str| serde_json::Value::from(text).to_string();
    let (matched, score) = match read.matched {
        Some((name, score)) => (quoted(name), format!("{score:.3}")),
        None => ("none".to_owned(), "none".to_owned()),
    };
    format!(
        "time: {stamp}\nraw: {}\nmatch: {matched}\nscore: {score}\ncards: {}\nslot: {}\nscreen: {}x{}\n",
        quoted(read.text),
        read.cards,
        read.slot,
        read.screen.0,
        read.screen.1,
    )
}

/// A kept picture's path as the log names it: the home folder written `~`, so the log holds no
/// account name for it.
pub fn shown(path: &Path) -> String {
    let var = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    shown_in(path, std::env::var_os(var).as_deref().map(Path::new))
}

fn shown_in(path: &Path, home: Option<&Path>) -> String {
    match home.filter(|home| home.components().count() > 1).and_then(|home| path.strip_prefix(home).ok()) {
        Some(rest) => Path::new("~").join(rest).display().to_string(),
        None => path.display().to_string(),
    }
}

/// `20261213T155058.123Z`: UTC, sortable, and a valid file name on every system.
fn stamp(now: SystemTime) -> String {
    let at = time::OffsetDateTime::from(now);
    format!(
        "{:04}{:02}{:02}T{:02}{:02}{:02}.{:03}Z",
        at.year(),
        at.month() as u8,
        at.day(),
        at.hour(),
        at.minute(),
        at.second(),
        at.millisecond()
    )
}

/// Removes every file older than [`MAX_AGE`], then the oldest pictures (and their text files)
/// past [`MAX_KEPT`]. The names start with the UTC time, so their order is the pictures' age.
pub(crate) fn tidy(folder: &Path, now: SystemTime) {
    let Ok(entries) = fs::read_dir(folder) else {
        return;
    };
    let mut pictures = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let old = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .ok()
            .and_then(|modified| now.duration_since(modified).ok())
            .is_some_and(|age| age > MAX_AGE);
        if old {
            let _ = fs::remove_file(&path);
        } else if path.extension().is_some_and(|ext| ext == "png") {
            pictures.push(path);
        }
    }
    if pictures.len() > MAX_KEPT {
        pictures.sort();
        for picture in &pictures[..pictures.len() - MAX_KEPT] {
            let _ = fs::remove_file(picture);
            let _ = fs::remove_file(picture.with_extension("txt"));
        }
    }
}

/// The folder, made if needed and private to this user, as the rest of the data folder is.
fn make_private(folder: &Path) -> std::io::Result<()> {
    fs::create_dir_all(folder)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(folder, fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_log_names_a_kept_picture_with_the_home_folder_as_a_tilde() {
        let home = Path::new("/home/examplehome");
        let picture = home.join(".local/share/tennoscope/reward-cards/20261213T155058.123Z-c4-s2.png");
        assert_eq!(
            shown_in(&picture, Some(home)),
            Path::new("~").join(".local/share/tennoscope/reward-cards/20261213T155058.123Z-c4-s2.png").display().to_string()
        );
        let elsewhere = Path::new("/srv/examplehomes/reward-cards/a.png");
        assert_eq!(shown_in(elsewhere, Some(home)), elsewhere.display().to_string());
        assert_eq!(shown_in(&picture, None), picture.display().to_string());
        assert_eq!(shown_in(&picture, Some(Path::new("/"))), picture.display().to_string());
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "tennoscope-reward-cards-{name}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn crop_in(dir: &Path, name: &str) -> PathBuf {
        let crop = dir.join(name);
        image::GrayImage::from_pixel(40, 8, image::Luma([200]))
            .save(&crop)
            .unwrap();
        crop
    }

    fn read<'a>(text: &'a str, matched: Option<(&'a str, f32)>, slot: usize) -> CardRead<'a> {
        CardRead {
            text,
            matched,
            cards: 4,
            slot,
            screen: (1920, 1080),
        }
    }

    #[test]
    fn the_switch_is_on_or_off_only_when_orbiter_says_so() {
        let on = serde_json::json!({ "reward": true, "keepCardPictures": true });
        let off = serde_json::json!({ "keepCardPictures": false });
        assert_eq!(switch_in(Some(&on)), Some(true));
        assert_eq!(switch_in(Some(&off)), Some(false));
        assert_eq!(switch_in(Some(&serde_json::json!({ "reward": true }))), None);
        assert_eq!(switch_in(None), None, "no file is not the switch turned off");
    }

    #[test]
    fn a_kept_read_has_its_text_file_and_a_repeat_is_not_kept_again() {
        let dir = scratch("keep");
        let folder = dir.join(FOLDER);
        let mut keeper = Keeper::default();
        // The files' own times are the clock's, and the age rule reads them against `now`.
        let now = SystemTime::now();
        let crop = crop_in(&dir, "crop-1.png");
        let kept = keeper
            .keep(&folder, &crop, &read("Forma\nBlueprlnt", Some(("Forma Blueprint", 0.81)), 2), now)
            .expect("kept");
        assert!(!crop.exists(), "moved, not copied");
        assert!(kept.exists());
        assert_eq!(
            kept.file_name().unwrap().to_str().unwrap(),
            format!("{}-c4-s2.png", stamp(now))
        );
        let text = fs::read_to_string(kept.with_extension("txt")).unwrap();
        assert_eq!(
            text,
            format!(
                "time: {}\nraw: \"Forma\\nBlueprlnt\"\nmatch: \"Forma Blueprint\"\n\
                 score: 0.810\ncards: 4\nslot: 2\nscreen: 1920x1080\n",
                stamp(now)
            )
        );
        let again = crop_in(&dir, "crop-2.png");
        assert!(
            keeper
                .keep(&folder, &again, &read("Forma\nBlueprlnt", None, 2), now + Duration::from_secs(1))
                .is_none(),
            "the same read a second later"
        );
        assert!(again.exists(), "a crop not kept is left for the caller to remove");
        let later = now + REPEAT_WINDOW + Duration::from_secs(1);
        assert!(keeper.keep(&folder, &again, &read("Forma\nBlueprlnt", None, 2), later).is_some());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_picture_is_named_by_its_utc_time() {
        let at = SystemTime::UNIX_EPOCH + Duration::from_millis(1_800_000_000_042);
        assert_eq!(stamp(at), "20270115T080000.042Z");
    }

    #[test]
    fn two_reads_in_the_same_millisecond_get_their_own_names() {
        let dir = scratch("same-time");
        let folder = dir.join(FOLDER);
        let mut keeper = Keeper::default();
        let now = SystemTime::now();
        let first = keeper.keep(&folder, &crop_in(&dir, "a.png"), &read("aaaaa", None, 0), now);
        let second = keeper.keep(&folder, &crop_in(&dir, "b.png"), &read("bbbbb", None, 0), now);
        assert_ne!(first.unwrap(), second.unwrap());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn pictures_older_than_seven_days_are_removed() {
        let dir = scratch("age");
        let now = SystemTime::now();
        let old = dir.join("20200101T000000.000Z-c4-s0.png");
        let fresh = dir.join("20200102T000000.000Z-c4-s1.png");
        for file in [&old, &old.with_extension("txt"), &fresh, &fresh.with_extension("txt")] {
            fs::write(file, b"x").unwrap();
        }
        let eight_days = now - Duration::from_secs(8 * 24 * 60 * 60);
        for file in [&old, &old.with_extension("txt")] {
            fs::File::options()
                .write(true)
                .open(file)
                .unwrap()
                .set_modified(eight_days)
                .unwrap();
        }
        tidy(&dir, now);
        assert!(!old.exists() && !old.with_extension("txt").exists());
        assert!(fresh.exists() && fresh.with_extension("txt").exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn at_most_two_hundred_pictures_are_kept_and_the_oldest_go_first() {
        let dir = scratch("cap");
        let folder = dir.join(FOLDER);
        let mut keeper = Keeper::default();
        let start = SystemTime::now();
        for n in 0..MAX_KEPT + 5 {
            let crop = crop_in(&dir, "crop.png");
            let at = start + Duration::from_millis(n as u64 * 10);
            assert!(keeper.keep(&folder, &crop, &read(&format!("read {n:04}"), None, 0), at).is_some());
        }
        let mut pictures = fs::read_dir(&folder)
            .unwrap()
            .flatten()
            .map(|entry| entry.file_name().into_string().unwrap())
            .filter(|name| name.ends_with(".png"))
            .collect::<Vec<_>>();
        pictures.sort();
        assert_eq!(pictures.len(), MAX_KEPT);
        assert_eq!(
            pictures[0],
            format!("{}-c4-s0.png", stamp(start + Duration::from_millis(50))),
            "the five oldest went"
        );
        let texts = fs::read_dir(&folder)
            .unwrap()
            .flatten()
            .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "txt"))
            .count();
        assert_eq!(texts, MAX_KEPT, "their text files went with them");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_switch_turned_off_empties_the_folder_and_silence_does_not() {
        let dir = scratch("off");
        let folder = dir.join(FOLDER);
        let mut keeper = Keeper::default();
        let now = SystemTime::now();
        keeper.keep(&folder, &crop_in(&dir, "c.png"), &read("ccccc", None, 1), now).unwrap();
        follow(&folder, None, now);
        assert!(folder.read_dir().unwrap().next().is_some(), "orbiter said nothing: kept");
        follow(&folder, Some(true), now);
        assert!(folder.read_dir().unwrap().next().is_some());
        follow(&folder, Some(false), now);
        assert!(!folder.exists(), "switched off: removed");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_running_tennoscope_tidies_old_pictures_with_the_switch_on_or_silent() {
        let dir = scratch("tidy-running");
        let now = SystemTime::now();
        let old = dir.join("20200101T000000.000Z-c4-s0.png");
        fs::write(&old, b"x").unwrap();
        let eight_days = now - Duration::from_secs(8 * 24 * 60 * 60);
        fs::File::options().write(true).open(&old).unwrap().set_modified(eight_days).unwrap();
        follow(&dir, Some(true), now);
        assert!(!old.exists(), "the switch on: the old picture goes");
        fs::write(&old, b"x").unwrap();
        fs::File::options().write(true).open(&old).unwrap().set_modified(eight_days).unwrap();
        follow(&dir, None, now);
        assert!(!old.exists(), "orbiter silent: the old picture goes too");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_in_the_folder_is_never_written_through() {
        use std::os::unix::fs::symlink;
        let dir = scratch("symlink");
        let folder = dir.join(FOLDER);
        fs::create_dir_all(&folder).unwrap();
        let now = SystemTime::now();
        let stem = format!("{}-c4-s1", stamp(now));
        let outside = dir.join("outside");
        let outside_png = dir.join("outside.png");
        symlink(&outside, folder.join(format!("{stem}.txt"))).unwrap();
        symlink(&outside_png, folder.join(format!("{stem}-2.png"))).unwrap();
        let kept = Keeper::default()
            .keep(&folder, &crop_in(&dir, "s.png"), &read("sssss", None, 1), now)
            .unwrap();
        assert!(!outside.exists() && !outside_png.exists(), "no dangling link was followed");
        assert_eq!(kept.file_name().unwrap().to_string_lossy(), format!("{stem}-3.png"));
        assert!(kept.with_extension("txt").exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn the_folder_is_private() {
        use std::os::unix::fs::PermissionsExt;
        let dir = scratch("private");
        let folder = dir.join(FOLDER);
        Keeper::default()
            .keep(&folder, &crop_in(&dir, "p.png"), &read("ppppp", None, 0), SystemTime::now())
            .unwrap();
        assert_eq!(fs::metadata(&folder).unwrap().permissions().mode() & 0o777, 0o700);
        fs::remove_dir_all(&dir).unwrap();
    }
}
