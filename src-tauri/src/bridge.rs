//! Two small files shared with a patched TennoScope during the void fissure reward screen.
//!
//! TennoScope reads the reward cards off the screen and writes their names to
//! `tennoscope-reward-screen.json`; MyOrbiter scores them and writes `orbiter-reward-pick.json`,
//! which TennoScope's overlay shows over the game. Both live in the user's runtime directory
//! (`$XDG_RUNTIME_DIR`, private to the user and cleared at logout). Without one they go in a
//! folder of the temp dir that only this user can open (`tennoscope-orbiter-<uid>`). If the folder
//! isn't safe, whichever of the two it is (someone else's, a link, or one others can open), the
//! bridge stays off.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

pub const CARDS_FILE: &str = "tennoscope-reward-screen.json";
pub const PICK_FILE: &str = "orbiter-reward-pick.json";
/// Your overlay settings (which overlays show, what the reward cards show), read by TennoScope.
pub const OVERLAY_FILE: &str = "orbiter-overlay.json";
/// A riven being cycled, both rolls and which to keep, for TennoScope to show over the game.
pub const RIVEN_FILE: &str = "orbiter-riven-cycle.json";
/// The relics as the official drop tables have them, for TennoScope's reward-card reader: its own
/// list is a fixed snapshot that knows no relic added since (a new Prime Access's Axi S21).
pub const RELICS_FILE: &str = "orbiter-relics.json";

/// Where the shared files go, or `None` if there is nowhere private to put them.
pub fn runtime_dir() -> Option<PathBuf> {
    runtime_dir_from(std::env::var_os("XDG_RUNTIME_DIR").map(PathBuf::from), &std::env::temp_dir(), uid())
}

/// `runtime_dir` for a folder the system names (`named`) and a temp folder. A named folder that
/// isn't private is refused, never swapped for the one in the temp folder: TennoScope goes by the
/// named one, so the two would look in different places.
fn runtime_dir_from(named: Option<PathBuf>, tmp: &Path, uid: u32) -> Option<PathBuf> {
    match named.filter(|p| p.is_dir()) {
        Some(dir) => is_private(&dir, uid).then_some(dir),
        None => private_dir_in(tmp, uid),
    }
}

/// Whether `dir` is a folder of this user's that nobody else can open.
#[cfg(unix)]
fn is_private(dir: &Path, uid: u32) -> bool {
    use std::os::unix::fs::MetadataExt;
    // symlink_metadata: a link planted by someone else is refused, not followed. Without the
    // slash or `/.` an address may end in, which would follow it.
    let dir: PathBuf = dir.components().collect();
    fs::symlink_metadata(dir).is_ok_and(|m| m.is_dir() && m.uid() == uid && m.mode() & 0o077 == 0)
}
/// Not looked at on Windows, where nothing sets the variable by itself and the temp folder is
/// inside the user's own.
#[cfg(not(unix))]
fn is_private(_dir: &Path, _uid: u32) -> bool {
    true
}

#[cfg(unix)]
fn uid() -> u32 {
    // SAFETY: getuid has no preconditions and cannot fail.
    unsafe { libc::getuid() }
}
#[cfg(not(unix))]
fn uid() -> u32 {
    0
}

/// `<tmp>/tennoscope-orbiter-<uid>`, made private to this user, and only used if it still is.
/// TennoScope's patch makes the same folder the same way.
#[cfg(unix)]
pub fn private_dir_in(tmp: &Path, uid: u32) -> Option<PathBuf> {
    use std::os::unix::fs::DirBuilderExt;
    let dir = tmp.join(format!("tennoscope-orbiter-{uid}"));
    let _ = fs::DirBuilder::new().mode(0o700).create(&dir);
    is_private(&dir, uid).then_some(dir)
}
#[cfg(not(unix))]
pub fn private_dir_in(tmp: &Path, _uid: u32) -> Option<PathBuf> {
    let dir = tmp.join("tennoscope-orbiter");
    fs::create_dir_all(&dir).ok()?;
    Some(dir)
}

/// What TennoScope saw: the card names in screen order, and when (unix ms). No cards: the screen closed.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ScreenCards {
    pub at: u64,
    pub cards: Vec<String>,
    /// The live prices the overlay shows, by card name, once TennoScope has them.
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub prices: std::collections::BTreeMap<String, u32>,
}

/// Why the card file can't be had: it can't be read at all (no permission, a folder in its place,
/// not text), or it doesn't parse (half written, or a shape this MyOrbiter doesn't know).
#[derive(Debug, Clone, PartialEq)]
pub enum CardsError {
    Read(String),
    Parse(String),
}

/// The most of serde's message the page shows: it can quote the file's own strings at any length.
pub const PARSE_WHY_CHARS: usize = 120;

impl CardsError {
    /// What the page says, once the file stayed this way for a poll.
    pub fn trouble(&self) -> String {
        match self {
            CardsError::Read(why) => format!("MyOrbiter can't read the file TennoScope writes the cards to ({CARDS_FILE}: {why})."),
            CardsError::Parse(why) => {
                let short: String = why.chars().take(PARSE_WHY_CHARS).collect();
                let more = if why.chars().count() > PARSE_WHY_CHARS { "…" } else { "" };
                format!("MyOrbiter can't read the cards TennoScope wrote ({CARDS_FILE}: {short}{more}). A TennoScope of another version may write them differently.")
            }
        }
    }
}

/// The card file as TennoScope wrote it, or why it can't be had.
pub fn read_cards_in(dir: &Path) -> Result<ScreenCards, CardsError> {
    let text = fs::read_to_string(dir.join(CARDS_FILE)).map_err(|e| CardsError::Read(e.to_string()))?;
    serde_json::from_str(&text).map_err(|e| CardsError::Parse(e.to_string()))
}

/// Said on the page when there's nowhere private for the shared files (`runtime_dir`).
pub const NO_PRIVATE_FOLDER: &str = "There's no private folder to share the reward screen with TennoScope (the one XDG_RUNTIME_DIR names, or without it the one in the temp folder, isn't private to you), so MyOrbiter can't read the cards.";

/// What a poll of the card file gives the page: the cards, and why there are none when it's known.
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct CardsPoll {
    pub cards: Option<ScreenCards>,
    /// No private folder (the bridge is off), or a card file that stays unreadable.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trouble: Option<String>,
}

type Stamp = (u64, std::time::SystemTime);

/// The card file as last read: its size and time, and what it held; and a file that didn't parse.
#[derive(Default)]
pub struct CardsKept {
    stamp: Option<Stamp>,
    cards: Option<ScreenCards>,
    bad: Option<(Stamp, CardsError)>,
}

/// The cards in `dir`: read with `read` (`read_cards_in`) only when the file's size or time changed
/// since the last read, else the cards that read gave. A file that can't be parsed gives the cards
/// of the last good read the first time (TennoScope part way through a write: the page keeps the
/// cards rather than blanking them for a poll), and is read again once it changes. Seen unchanged
/// on a later poll, it isn't half written: no cards, and why.
pub fn read_cards_kept(dir: &Path, kept: &mut CardsKept, read: impl FnOnce(&Path) -> Result<ScreenCards, CardsError>) -> CardsPoll {
    let stamp = fs::metadata(dir.join(CARDS_FILE)).ok().and_then(|m| Some((m.len(), m.modified().ok()?)));
    let Some(stamp) = stamp else {
        *kept = CardsKept::default();
        return CardsPoll::default();
    };
    if kept.stamp == Some(stamp) {
        return CardsPoll { cards: kept.cards.clone(), trouble: None };
    }
    if let Some((bad, why)) = &kept.bad {
        if *bad == stamp {
            return CardsPoll { cards: None, trouble: Some(why.trouble()) };
        }
    }
    match read(dir) {
        Ok(cards) => {
            *kept = CardsKept { stamp: Some(stamp), cards: Some(cards.clone()), bad: None };
            CardsPoll { cards: Some(cards), trouble: None }
        }
        Err(why) => {
            kept.bad = Some((stamp, why));
            CardsPoll { cards: kept.cards.clone(), trouble: None }
        }
    }
}

/// Written whole and renamed into place, so TennoScope never reads half a file. Each write has a
/// temp file of its own: two picks written at once mustn't share (and fail on) one.
pub fn write_pick_in(dir: &Path, pick: &Value) -> Result<(), String> {
    let bytes = serde_json::to_vec(pick).map_err(|e| e.to_string())?;
    crate::write_atomic(&dir.join(PICK_FILE), &bytes, false).map_err(|e| e.to_string())
}

/// Written when a read of the inventory shows a riven cycle waiting; TennoScope shows it until `until`.
pub fn write_riven_in(dir: &Path, cycle: &Value) -> Result<(), String> {
    let bytes = serde_json::to_vec(cycle).map_err(|e| e.to_string())?;
    crate::write_atomic(&dir.join(RIVEN_FILE), &bytes, false).map_err(|e| e.to_string())
}

/// The relics a trader always sells, by "Era Code" (Palladino's Requiem I–IV): the same as the
/// page's list, `src/lib/data/relic-sellers.json` (a test holds the two equal).
const RELIC_SELLERS: [&str; 4] = ["Requiem I", "Requiem II", "Requiem III", "Requiem IV"];

/**
 * MyOrbiter's relic data (relicdata.rs) the way TennoScope reads a relic list (WFCD's Relics.json):
 * one record per relic and refinement, by its in-game path, with its rewards' names and whether
 * it's vaulted. TennoScope knows only vaulted or not: a relic in a drop table, or one a trader always
 * sells (a vendor relic, as gettable), is not; the rest is. Baro's stock comes and goes with the
 * worldstate, which only the page reads: his relics are vaulted here, and the page's pick says
 * "farmable" for their rewards while he has them. Relics with no known path are left out:
 * TennoScope finds relics by path.
 */
pub fn relics_for_tennoscope(data: &Value) -> Value {
    let mut path_of: std::collections::HashMap<&str, Vec<&str>> = std::collections::HashMap::new();
    if let Some(paths) = data["paths"].as_object() {
        for (path, name) in paths {
            if let Some(n) = name.as_str() {
                path_of.entry(n).or_default().push(path.as_str());
            }
        }
    }
    let drops = data["drops"].as_object();
    let mut out = Vec::new();
    for relic in data["relics"].as_array().into_iter().flatten() {
        let Some(name) = relic["name"].as_str() else { continue };
        let Some(paths) = path_of.get(name) else { continue };
        // "Axi S21 Radiant" → "Axi S21": what the drop places are listed under.
        let base = name.rsplit_once(' ').map_or(name, |(b, _)| b);
        let in_tables = drops.is_some_and(|d| d.get(base).and_then(Value::as_array).is_some_and(|a| !a.is_empty()));
        let vaulted = !in_tables && !RELIC_SELLERS.contains(&base);
        let rewards: Vec<Value> = relic["rewards"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|r| Some(serde_json::json!({ "rarity": r["rarity"], "chance": r["chance"], "item": { "name": r["name"].as_str()? } })))
            .collect();
        if rewards.is_empty() {
            continue;
        }
        for path in paths {
            out.push(serde_json::json!({ "uniqueName": path, "name": name, "vaulted": vaulted, "rewards": rewards }));
        }
    }
    Value::Array(out)
}

/// The relic list for TennoScope, as written.
fn relics_bytes(data: &Value) -> Result<Vec<u8>, String> {
    let list = relics_for_tennoscope(data);
    if !list.as_array().is_some_and(|a| !a.is_empty()) {
        return Err("no relics with a known path".into());
    }
    serde_json::to_vec(&list).map_err(|e| e.to_string())
}

/// Written when MyOrbiter starts (from its cached tables), whatever is there.
pub fn write_relics_in(dir: &Path, data: &Value) -> Result<(), String> {
    let bytes = relics_bytes(data)?;
    crate::write_atomic(&dir.join(RELICS_FILE), &bytes, false).map_err(|e| e.to_string())
}

/// Written when the tables are read again, only if the list differs from the file there (or there
/// is none): the same tables come back at nearly every read, and the file's time is a change the
/// page reloads the collection for. Whether it was written.
pub fn write_relics_changed(dir: &Path, data: &Value) -> Result<bool, String> {
    let bytes = relics_bytes(data)?;
    let path = dir.join(RELICS_FILE);
    if fs::read(&path).is_ok_and(|held| held == bytes) {
        return Ok(false);
    }
    crate::write_atomic(&path, &bytes, false).map_err(|e| e.to_string())?;
    Ok(true)
}

/// Written whenever the overlay settings change; TennoScope reads it when it's about to draw.
pub fn write_overlay_in(dir: &Path, prefs: &Value) -> Result<(), String> {
    let bytes = serde_json::to_vec(prefs).map_err(|e| e.to_string())?;
    crate::write_atomic(&dir.join(OVERLAY_FILE), &bytes, false).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn relics_go_to_tennoscope_by_path_with_vaulting() {
        let data = serde_json::json!({
            "relics": [
                { "name": "Axi S21 Radiant", "rewards": [{ "name": "Gyre Prime Blueprint", "chance": 20, "rarity": "Uncommon" }] },
                { "name": "Lith A1 Intact", "rewards": [{ "name": "Forma Blueprint", "chance": 25.33, "rarity": "Common" }] },
                { "name": "Requiem I Intact", "rewards": [{ "name": "Kuva", "chance": 25.33, "rarity": "Common" }] },
                { "name": "Neo Z9 Intact", "rewards": [{ "name": "Unknown Part", "chance": 2, "rarity": "Rare" }] }
            ],
            "drops": { "Axi S21": [{ "location": "Void/Mot", "chance": 0.25 }], "Lith A1": [] },
            "paths": {
                "/Lotus/Types/Game/Projections/T4VoidProjectionCitrinePrimeAPlatinum": "Axi S21 Radiant",
                "/Lotus/Types/Game/Projections/T1VoidProjectionABronze": "Lith A1 Intact",
                "/Lotus/Types/Game/Projections/T5VoidProjectionRequiemIBronze": "Requiem I Intact"
            }
        });
        let list = relics_for_tennoscope(&data);
        let by = |p: &str| list.as_array().unwrap().iter().find(|r| r["uniqueName"].as_str().unwrap().ends_with(p)).cloned().unwrap();
        let s21 = by("CitrinePrimeAPlatinum");
        assert_eq!(s21["rewards"][0]["item"]["name"], "Gyre Prime Blueprint");
        assert_eq!(s21["vaulted"], false);
        assert_eq!(by("T1VoidProjectionABronze")["vaulted"], true, "drops nowhere: vaulted");
        assert_eq!(by("RequiemIBronze")["vaulted"], false, "drops nowhere, but Palladino sells it: a vendor relic, gettable");
        assert_eq!(list.as_array().unwrap().len(), 3, "a relic with no known path is left out");
    }

    /// A relic in a drop table is never vaulted, whoever sells it; one in no table that no trader
    /// always sells always is (Baro's stock is the page's to say), Requiem or not.
    #[test]
    fn only_the_tables_and_the_fixed_sellers_decide_vaulting_for_tennoscope() {
        let rewards = serde_json::json!([{ "name": "Forma Blueprint", "chance": 25.33, "rarity": "Common" }]);
        let names = ["Requiem I Intact", "Requiem II Intact", "Requiem V Intact", "Neo O1 Intact", "Lith M11 Intact"];
        let data = serde_json::json!({
            "relics": names.iter().map(|n| serde_json::json!({ "name": n, "rewards": rewards })).collect::<Vec<_>>(),
            "drops": { "Requiem I": [{ "location": "Somewhere", "chance": 1.0 }], "Lith M11": [{ "location": "Perita", "chance": 2.0 }], "Neo O1": [] },
            "paths": names.iter().enumerate().map(|(i, n)| (format!("/P/{i}"), serde_json::json!(n))).collect::<serde_json::Map<_, _>>()
        });
        let list = relics_for_tennoscope(&data);
        let vaulted = |name: &str| list.as_array().unwrap().iter().find(|r| r["name"] == name).unwrap()["vaulted"].clone();
        assert_eq!(vaulted("Requiem I Intact"), false, "in a table and sold: farmable");
        assert_eq!(vaulted("Requiem II Intact"), false, "in no table, but Palladino always sells it");
        assert_eq!(vaulted("Lith M11 Intact"), false, "in a table");
        assert_eq!(vaulted("Requiem V Intact"), true, "a Requiem relic in no table that nobody sells is vaulted");
        assert_eq!(vaulted("Neo O1 Intact"), true, "Baro's: vaulted here, whatever his stock");
    }

    /// The fixed sellers here are the page's (`src/lib/data/relic-sellers.json`).
    #[test]
    fn the_fixed_sellers_are_the_pages() {
        let page: serde_json::Map<String, Value> = serde_json::from_str(include_str!("../../src/lib/data/relic-sellers.json")).unwrap();
        let mut ours: Vec<&str> = RELIC_SELLERS.to_vec();
        let mut theirs: Vec<&str> = page.keys().map(String::as_str).collect();
        ours.sort_unstable();
        theirs.sort_unstable();
        assert_eq!(ours, theirs);
    }

    /// The relic tables are read again at start and every 3 hours, and nearly always come back
    /// the same: the file TennoScope reads (whose time also makes the page read the collection
    /// again) is written only when what it holds changes, or when it is missing. Writes are counted
    /// by the file's inode: each write puts a new file in its place.
    #[cfg(unix)]
    #[test]
    fn the_relic_tables_are_written_again_only_when_they_changed() {
        use std::os::unix::fs::MetadataExt;
        let dir = std::env::temp_dir().join(format!("myorbiter-relics-kept-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let data = |paths: serde_json::Value| serde_json::json!({
            "hash": "h1",
            "checkedAt": 1,
            "relics": [{ "name": "Lith A1 Intact", "rewards": [{ "name": "Forma Blueprint", "chance": 25.33, "rarity": "Common" }] }],
            "drops": { "Lith A1": [] },
            "paths": paths
        });
        let one = data(serde_json::json!({ "/Lotus/Types/Game/Projections/T1VoidProjectionABronze": "Lith A1 Intact" }));
        let inode = || fs::metadata(dir.join(RELICS_FILE)).unwrap().ino();
        let mut writes = std::collections::BTreeSet::new();
        for _ in 0..2 {
            write_relics_changed(&dir, &one).unwrap();
            writes.insert(inode());
        }
        assert_eq!(writes.len(), 1, "two calls with the same tables: one write");
        // Checked again later (another `checkedAt`), the same: still not written.
        let mut again = one.clone();
        again["checkedAt"] = 2.into();
        assert_eq!(write_relics_changed(&dir, &again), Ok(false));
        // The same tables with a relic path more (WFCD's list read again): written.
        let more = data(serde_json::json!({
            "/Lotus/Types/Game/Projections/T1VoidProjectionABronze": "Lith A1 Intact",
            "/Lotus/Types/Game/Projections/T1VoidProjectionBBronze": "Lith A1 Intact"
        }));
        assert_eq!(write_relics_changed(&dir, &more), Ok(true));
        assert_ne!(inode(), *writes.iter().next().unwrap());
        // Gone (TennoScope's folder cleared): written again.
        fs::remove_file(dir.join(RELICS_FILE)).unwrap();
        assert_eq!(write_relics_changed(&dir, &more), Ok(true));
        assert!(dir.join(RELICS_FILE).is_file());
        // At start it is written whatever is there.
        let before = inode();
        write_relics_in(&dir, &more).unwrap();
        assert_ne!(inode(), before);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn round_trip() {
        let dir = std::env::temp_dir().join(format!("myorbiter-bridge-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        assert!(read_cards_in(&dir).is_err());
        fs::write(dir.join(CARDS_FILE), r#"{"at": 5, "cards": ["Rhino Prime Systems", "Forma Blueprint"]}"#).unwrap();
        assert_eq!(read_cards_in(&dir), Ok(ScreenCards { at: 5, cards: vec!["Rhino Prime Systems".into(), "Forma Blueprint".into()], prices: Default::default() }));
        fs::write(dir.join(CARDS_FILE), "{not json").unwrap();
        assert!(read_cards_in(&dir).is_err());
        write_pick_in(&dir, &serde_json::json!({"best": 1})).unwrap();
        assert_eq!(fs::read_to_string(dir.join(PICK_FILE)).unwrap(), r#"{"best":1}"#);
        fs::remove_dir_all(&dir).unwrap();
    }

    /// The card file is asked for every 0.8 s; it is read (and parsed) only when its size or time
    /// changed since the last read. Counted with the reader.
    #[test]
    fn the_card_file_is_read_again_only_when_it_changed() {
        let dir = std::env::temp_dir().join(format!("myorbiter-cards-kept-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let at = |p: CardsPoll| p.cards.map(|c| c.at);
        let mut kept = CardsKept::default();
        let mut reads = 0;
        let mut poll = |kept: &mut CardsKept| read_cards_kept(&dir, kept, |d| { reads += 1; read_cards_in(d) });
        assert_eq!(poll(&mut kept), CardsPoll::default(), "no file: nothing, and nothing wrong");
        fs::write(dir.join(CARDS_FILE), r#"{"at": 5, "cards": ["Rhino Prime Systems"]}"#).unwrap();
        let first = poll(&mut kept);
        assert_eq!(first.cards.as_ref().map(|c| c.at), Some(5));
        assert_eq!(poll(&mut kept), first, "the same file: the cards kept");
        assert_eq!(poll(&mut kept), first);
        drop(poll);
        assert_eq!(reads, 1, "three polls of the same file read it once (the poll before it existed found no file)");

        // A new screen: another size, so it is read.
        let mut reads = 0;
        fs::write(dir.join(CARDS_FILE), r#"{"at": 6, "cards": ["Rhino Prime Systems", "Forma Blueprint"]}"#).unwrap();
        let next = read_cards_kept(&dir, &mut kept, |d| { reads += 1; read_cards_in(d) });
        assert_eq!((reads, at(next)), (1, Some(6)));
        // A file caught half written: the last cards stay (the page doesn't blank them for a poll),
        // and once whole it is read again.
        let mut reads = 0;
        fs::write(dir.join(CARDS_FILE), r#"{"at": 7, "cards": ["Rhino Pr"#).unwrap();
        let half = read_cards_kept(&dir, &mut kept, |d| { reads += 1; read_cards_in(d) });
        assert_eq!((at(half.clone()), half.trouble), (Some(6), None));
        fs::write(dir.join(CARDS_FILE), r#"{"at": 7, "cards": ["Rhino Prime Chassis"]}"#).unwrap();
        assert_eq!(at(read_cards_kept(&dir, &mut kept, |d| { reads += 1; read_cards_in(d) })), Some(7));
        assert_eq!(reads, 2);
        // Gone: nothing, and nothing kept.
        fs::remove_file(dir.join(CARDS_FILE)).unwrap();
        assert_eq!(read_cards_kept(&dir, &mut kept, read_cards_in), CardsPoll::default());
        fs::remove_dir_all(&dir).unwrap();
    }

    /// A card file that stays unparseable (a TennoScope writing another shape) is said so on the
    /// page, after one poll that kept the last cards in case it was only half written.
    #[test]
    fn a_card_file_that_stays_unreadable_is_said_so() {
        let dir = std::env::temp_dir().join(format!("myorbiter-cards-bad-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let mut kept = CardsKept::default();
        fs::write(dir.join(CARDS_FILE), r#"{"at": 5, "cards": ["Rhino Prime Systems"]}"#).unwrap();
        assert_eq!(read_cards_kept(&dir, &mut kept, read_cards_in).cards.map(|c| c.at), Some(5));
        fs::write(dir.join(CARDS_FILE), r#"{"at": 6, "cards": "Rhino Prime Systems, Forma Blueprint"}"#).unwrap();
        let first = read_cards_kept(&dir, &mut kept, read_cards_in);
        assert_eq!((first.cards.map(|c| c.at), first.trouble), (Some(5), None), "first: maybe half written, the last cards kept");
        let mut reads = 0;
        let again = read_cards_kept(&dir, &mut kept, |d| { reads += 1; read_cards_in(d) });
        assert_eq!((again.cards, reads), (None, 0), "unchanged: not read again, and no cards");
        let why = again.trouble.expect("said why");
        assert!(why.contains(CARDS_FILE) && why.contains("invalid type") && why.contains("another version"), "{why}");
        // Written again in a shape it knows: read, and nothing wrong.
        fs::write(dir.join(CARDS_FILE), r#"{"at": 8, "cards": ["Forma Blueprint"]}"#).unwrap();
        let ok = read_cards_kept(&dir, &mut kept, read_cards_in);
        assert_eq!((ok.cards.map(|c| c.at), ok.trouble), (Some(8), None));
        fs::remove_dir_all(&dir).unwrap();
    }

    /// A file that can't be opened says what failed, without the hint about TennoScope's version;
    /// serde's message is cut to PARSE_WHY_CHARS, since it can quote the file at any length.
    #[test]
    fn the_cards_trouble_says_what_failed_and_stays_short() {
        let dir = std::env::temp_dir().join(format!("myorbiter-cards-io-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        // A folder in the file's place: it has a size and a time, but can't be read.
        fs::create_dir_all(dir.join(CARDS_FILE)).unwrap();
        let mut kept = CardsKept::default();
        assert_eq!(read_cards_kept(&dir, &mut kept, read_cards_in).trouble, None, "first: maybe a moment's trouble");
        let why = read_cards_kept(&dir, &mut kept, read_cards_in).trouble.expect("said why");
        assert!(why.starts_with("MyOrbiter can't read the file") && why.contains(CARDS_FILE) && !why.contains("another version"), "{why}");
        fs::remove_dir_all(dir.join(CARDS_FILE)).unwrap();
        // No permission to read it (unix; root reads anything, so only checked when refused).
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::write(dir.join(CARDS_FILE), r#"{"at": 5, "cards": []}"#).unwrap();
            fs::set_permissions(dir.join(CARDS_FILE), fs::Permissions::from_mode(0o000)).unwrap();
            if let Err(e) = read_cards_in(&dir) {
                assert!(matches!(e, CardsError::Read(_)), "{e:?}");
                assert!(!e.trouble().contains("another version"));
            }
            fs::remove_file(dir.join(CARDS_FILE)).unwrap();
        }
        // A long string quoted by serde: cut, and marked as cut.
        let long = "Rhino Prime Systems, ".repeat(40);
        fs::write(dir.join(CARDS_FILE), format!(r#"{{"at": 5, "cards": "{long}"}}"#)).unwrap();
        let e = read_cards_in(&dir).unwrap_err();
        assert!(matches!(e, CardsError::Parse(_)));
        let said = e.trouble();
        assert!(said.contains("another version") && said.contains('…'), "{said}");
        assert!(said.chars().count() < PARSE_WHY_CHARS + 200, "{} chars", said.chars().count());
        fs::remove_dir_all(&dir).unwrap();
    }

    /// The folder `XDG_RUNTIME_DIR` names gets the check the one in the temp folder has.
    #[cfg(unix)]
    #[test]
    fn the_folder_the_system_names_is_used_only_while_private() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = std::env::temp_dir().join(format!("myorbiter-named-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let named = tmp.join("run");
        fs::create_dir_all(&named).unwrap();
        let open_to = |mode: u32| fs::set_permissions(&named, fs::Permissions::from_mode(mode)).unwrap();
        let me = uid();
        let got = |dir: PathBuf| runtime_dir_from(Some(dir), &tmp, me);
        open_to(0o700);
        assert_eq!(got(named.clone()), Some(named.clone()));
        // Open to others, in any way: refused, and not swapped for the folder in the temp folder,
        // which TennoScope wouldn't look in.
        for mode in [0o777, 0o1777, 0o755, 0o750, 0o710, 0o701] {
            open_to(mode);
            assert_eq!(got(named.clone()), None, "{mode:o}");
        }
        assert!(!tmp.join(format!("tennoscope-orbiter-{me}")).exists());
        open_to(0o700);
        // Someone else's (to another user's MyOrbiter this one is).
        assert_eq!(runtime_dir_from(Some(named.clone()), &tmp, me + 1), None);
        // A link to it, however its address is written.
        let link = tmp.join("link");
        std::os::unix::fs::symlink(&named, &link).unwrap();
        for end in ["", "/", "/."] {
            assert_eq!(got(PathBuf::from(format!("{}{end}", link.display()))), None, "link{end}");
            let plain = PathBuf::from(format!("{}{end}", named.display()));
            assert_eq!(got(plain.clone()), Some(plain), "folder{end}");
        }
        // None named, or one that isn't there: the folder in the temp folder, as before.
        let own = Some(tmp.join(format!("tennoscope-orbiter-{me}")));
        assert_eq!(runtime_dir_from(None, &tmp, me), own);
        assert_eq!(got(tmp.join("gone")), own);
        fs::remove_dir_all(&tmp).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn private_dir_is_made_private_and_checked() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = std::env::temp_dir().join(format!("myorbiter-private-{}", std::process::id()));
        fs::create_dir_all(&tmp).unwrap();
        let me = uid();
        let dir = private_dir_in(&tmp, me).expect("made");
        assert_eq!(fs::metadata(&dir).unwrap().permissions().mode() & 0o777, 0o700);
        // Opened up to others: refused.
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(private_dir_in(&tmp, me), None);
        // Someone else's uid: refused (the folder is ours, not theirs).
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).unwrap();
        fs::rename(&dir, tmp.join(format!("tennoscope-orbiter-{}", me + 1))).unwrap();
        assert_eq!(private_dir_in(&tmp, me + 1), None);
        // A symlink in its place: refused.
        std::os::unix::fs::symlink(&tmp, tmp.join(format!("tennoscope-orbiter-{me}"))).unwrap();
        assert_eq!(private_dir_in(&tmp, me), None);
        fs::remove_dir_all(&tmp).unwrap();
    }
}
