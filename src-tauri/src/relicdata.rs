//! Relics as the game has them now: what each one holds at each refinement, and which ones drop
//! somewhere (the rest are vaulted). TennoScope's relic list lags a new Prime Access by days or
//! weeks, so MyOrbiter reads the official drop tables itself, through drops.warframestat.us (which
//! republishes them within a day or two), and lays them over TennoScope's list (see relicData.ts).
//!
//! Checked at most twice a day: a tiny `info.json` says whether the tables changed, and only then
//! are the two big files (about 7 MB) read again. WFCD's relic list gives each relic's in-game path
//! (Varzia's stock and your inventory go by path); it is read with them, and on its own at a check
//! where the tables are the same but a relic they drop has no path yet (WFCD's list lagged them).
//! A relic in no drop table is vaulted unless a trader sells it (relicKinds.ts). The result is kept in MyOrbiter's config folder,
//! so it's there offline and on the next start.

use serde_json::{json, Map, Value};
use std::fs;
use std::path::Path;
use crate::tablecache::{fresh, get, now};

const DROPS: &str = "https://drops.warframestat.us/data";
const WFCD_RELICS: &str = "https://raw.githubusercontent.com/WFCD/warframe-items/master/data/json/Relics.json";
/// How long a check holds: the tables change with updates, a few times a month.
const FRESH: u64 = 12 * 3600;
const FILE: &str = "relic-data.json";

/// "ETERNA" → "Eterna"; "A13" stays.
fn title(code: &str) -> String {
    if code.chars().any(|c| c.is_ascii_digit()) || code.len() <= 3 {
        return code.to_string();
    }
    let mut out = String::new();
    for (i, c) in code.chars().enumerate() {
        if i == 0 { out.extend(c.to_uppercase()) } else { out.extend(c.to_lowercase()) }
    }
    out
}

/// "Mercury/Apollodorus (<b>Survival</b>), Rotation B" → without the markup.
fn plain(place: &str) -> String {
    place.replace("<b>", "").replace("</b>", "")
}

/// The compact form the page uses: relics with their rewards, drop places per relic, paths.
fn compact(relics: &Value, all: &Value, wfcd: Option<&Value>, hash: &str, modified: u64) -> Value {
    let mut list = Vec::new();
    for r in relics["relics"].as_array().into_iter().flatten() {
        let (Some(tier), Some(code), Some(state)) = (r["tier"].as_str(), r["relicName"].as_str(), r["state"].as_str()) else { continue };
        let rewards: Vec<Value> = r["rewards"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|w| Some(json!({ "name": w["itemName"].as_str()?, "chance": w["chance"].as_f64()?, "rarity": w["rarity"].as_str().unwrap_or("") })))
            .collect();
        list.push(json!({ "name": format!("{tier} {} {state}", title(code)), "rewards": rewards }));
    }
    let mut drops: Map<String, Value> = Map::new();
    // A refined relic as a reward ("Lith A13 Relic (Radiant)") is the same relic dropping there:
    // its place counts too, after the intact rows, where the relic has no intact row of its own. Its
    // location names the refinement ("…, Rotation C (Radiant)"), so its chance is not read as an
    // intact relic's.
    let mut refined: Vec<(&str, String, Value)> = Vec::new();
    for d in all.as_array().into_iter().flatten() {
        let Some(item) = d["item"].as_str() else { continue };
        let (item, refinement) = match item.strip_suffix(')').and_then(|s| s.rsplit_once(" (")) {
            Some((name, state @ ("Exceptional" | "Flawless" | "Radiant" | "Intact"))) => (name, Some(state)),
            _ => (item, None),
        };
        let Some(base) = item.strip_suffix(" Relic") else { continue };
        let place = plain(d["place"].as_str().unwrap_or(""));
        let location = match refinement {
            Some(state) => format!("{place} ({state})"),
            None => place.clone(),
        };
        let entry = json!({ "location": location, "chance": d["chance"].as_f64().unwrap_or(0.0), "rarity": d["rarity"].as_str().unwrap_or("") });
        if refinement.is_some() {
            refined.push((base, place, entry));
            continue;
        }
        drops.entry(base.to_string()).or_insert_with(|| Value::Array(Vec::new())).as_array_mut().expect("array").push(entry);
    }
    // Places the relic already has, by their plain name: an intact row, or a refined one taken first.
    let mut seen: std::collections::HashSet<(String, String)> = drops
        .iter()
        .flat_map(|(base, list)| list.as_array().into_iter().flatten().filter_map(move |e| Some((base.clone(), e["location"].as_str()?.to_string()))))
        .collect();
    for (base, place, entry) in refined {
        if seen.insert((base.to_string(), place)) {
            drops.entry(base.to_string()).or_insert_with(|| Value::Array(Vec::new())).as_array_mut().expect("array").push(entry);
        }
    }
    // Best chance first, as TennoScope's are.
    for v in drops.values_mut() {
        if let Some(a) = v.as_array_mut() {
            a.sort_by(|x, y| y["chance"].as_f64().unwrap_or(0.0).total_cmp(&x["chance"].as_f64().unwrap_or(0.0)));
        }
    }
    let paths = relic_paths(wfcd);
    json!({ "hash": hash, "modified": modified, "checkedAt": now(), "relics": list, "drops": drops, "paths": paths, "bounties": bounties(all), "sortie": sortie(all) })
}

/// Each relic's in-game path and name, from WFCD's relic list; none without it.
fn relic_paths(wfcd: Option<&Value>) -> Map<String, Value> {
    let mut paths: Map<String, Value> = Map::new();
    for r in wfcd.and_then(|w| w.as_array()).into_iter().flatten() {
        if let (Some(u), Some(n)) = (r["uniqueName"].as_str(), r["name"].as_str()) {
            paths.insert(u.to_string(), Value::String(n.to_string()));
        }
    }
    paths
}

/// The relics the drop tables drop somewhere that have no path in the saved copy, by "Era Code"
/// ("Lith M11"), sorted. By code, so a relic's four refinements count as one and Requiem Eterna,
/// which WFCD names "Requiem Eterna Relic" (it has no refinement), counts as having its path.
fn paths_missing(c: &Value) -> Vec<String> {
    let base = |name: &str| name.rsplit_once(' ').map_or(name, |(b, _)| b).to_string();
    let with_path: std::collections::HashSet<String> = c["paths"].as_object().into_iter().flatten().filter_map(|(_, n)| n.as_str().map(base)).collect();
    let drops = c["drops"].as_object();
    let missing: std::collections::BTreeSet<String> = c["relics"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|r| r["name"].as_str().map(base))
        .filter(|b| drops.and_then(|d| d.get(b)).and_then(Value::as_array).is_some_and(|a| !a.is_empty()) && !with_path.contains(b))
        .collect();
    missing.into_iter().collect()
}

/// The codes last logged as having no path, so the log has one line per change, not one per check.
static LAST_MISSING: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

/// Logs which relics the drop tables drop still have no path after a check, once per change.
fn log_missing(missing: &[String]) {
    let Ok(mut last) = LAST_MISSING.lock() else { return };
    if last.as_slice() == missing {
        return;
    }
    *last = missing.to_vec();
    if !missing.is_empty() {
        log::info!(target: "myorbiter::app", "relic tables: {} relic(s) the drop tables drop have no path in WFCD's relic list yet: {}", missing.len(), missing.join(", "));
    }
}

/// What the Sortie pays at the end, one reward from this table: `{ name, chance, rarity }`, best
/// chance first. The worldstate only says the pool's name.
fn sortie(all: &Value) -> Vec<Value> {
    let mut out: Vec<Value> = all
        .as_array()
        .into_iter()
        .flatten()
        .filter(|d| d["place"].as_str() == Some("Sorties"))
        .filter_map(|d| Some(json!({ "name": d["item"].as_str()?, "chance": d["chance"].as_f64()?, "rarity": d["rarity"].as_str().unwrap_or("") })))
        .collect();
    out.sort_by(|x, y| y["chance"].as_f64().unwrap_or(0.0).total_cmp(&x["chance"].as_f64().unwrap_or(0.0)));
    out
}

/// The bounty reward tables the worldstate doesn't carry: the Zariman's, Albrecht's
/// Laboratories' (Cavia) and Höllvania's (1999). Their missions rotate in game, but each level
/// tier always pays from the same table, so these are what the Bounties card shows on hover.
/// `{ place, level, rotation, rewards }`, best chance first; place is zariman, cavia, hex, cetus,
/// fortuna, necralisk or vault (the Cambion Drift's Isolation Vaults). In the open worlds the
/// rotation (A, B or C) is which of three tables the game is paying from this time (a bounty's
/// reward path names it: `TierATableCRewards`); the page puts them together where it can't tell.
fn bounties(all: &Value) -> Value {
    // The open worlds' tables too: when the bounties come from the game's own worldstate (the API
    // is down), each one's rewards are its level's table.
    const KINDS: [(&str, &str); 7] = [
        ("Zariman Bounty", "zariman"),
        ("Entrati Lab Bounty", "cavia"),
        ("WF1999 Bounty", "hex"),
        ("Cetus Bounty", "cetus"),
        ("Orb Vallis Bounty", "fortuna"),
        ("Cambion Drift Bounty", "necralisk"),
        ("Isolation Vault", "vault"),
    ];
    let mut tiers: Vec<(String, String, String, Vec<Value>)> = Vec::new();
    for d in all.as_array().into_iter().flatten() {
        let (Some(place), Some(item)) = (d["place"].as_str(), d["item"].as_str()) else { continue };
        let place = plain(place);
        // The vaults' Arcana table is a bonus on top of the vault's own: the bounty's pool is the latter.
        if place.contains("Arcana Isolation Vault") {
            continue;
        }
        let Some((kind, key)) = KINDS.iter().find(|(k, _)| place.contains(k)) else { continue };
        // "Zariman Ten Zero (Level  50 - 55 Zariman Bounty), Rotation C" → "50 - 55"
        let Some(level) = place.split("Level").nth(1).and_then(|r| r.split(kind).next()) else { continue };
        let level = level.split_whitespace().collect::<Vec<_>>().join(" ");
        let rotation = place.rsplit("Rotation ").next().filter(|_| place.contains("Rotation ")).unwrap_or("").trim().to_string();
        let reward = json!({ "name": item, "chance": d["chance"].as_f64().unwrap_or(0.0), "rarity": d["rarity"].as_str().unwrap_or("") });
        match tiers.iter_mut().find(|(p, l, r, _)| p == key && *l == level && *r == rotation) {
            Some((_, _, _, rewards)) => rewards.push(reward),
            None => tiers.push((key.to_string(), level, rotation, vec![reward])),
        }
    }
    let low = |level: &str| level.split(' ').next().and_then(|n| n.parse::<u32>().ok()).unwrap_or(0);
    tiers.sort_by(|a, b| a.0.cmp(&b.0).then(low(&a.1).cmp(&low(&b.1))).then(a.2.cmp(&b.2)));
    Value::Array(
        tiers
            .into_iter()
            .map(|(place, level, rotation, mut rewards)| {
                rewards.sort_by(|x, y| y["chance"].as_f64().unwrap_or(0.0).total_cmp(&x["chance"].as_f64().unwrap_or(0.0)));
                json!({ "place": place, "level": level, "rotation": rotation, "rewards": rewards })
            })
            .collect(),
    )
}

/// The cached relic data as last read, whatever its age; None before the first read.
pub fn cached(dir: &Path) -> Option<Value> {
    fs::read(dir.join(FILE)).ok().and_then(|b| serde_json::from_slice(&b).ok())
}

/// The relic data: from the cache while it's fresh (or when the site can't be reached), else read
/// again. `force`: check now whatever the age. Errors only when there's nothing at all.
pub fn relic_data(dir: &Path, force: bool) -> Result<Value, String> {
    relic_data_with(dir, force, get)
}

/// `relic_data`, with `get` for each download (its address and time limit in seconds).
fn relic_data_with(dir: &Path, force: bool, get: impl Fn(&str, u64) -> Result<Value, String>) -> Result<Value, String> {
    let path = dir.join(FILE);
    let cached: Option<Value> = fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok());
    // A cache from before the bounty tables (the open worlds' ones, the Sortie's) were kept, or one
    // with no relic drops, is read again; it's still what's used if the tables can't be reached.
    // The Sortie's table was the last part added, so its key marks a copy of today's shape. What
    // the tables hold isn't asked for: rows whose wording changed (no Cetus tier read, say) mustn't
    // make every call read the 7 MB again.
    let complete = cached.as_ref().is_some_and(|c| usable(c) && c["bounties"].is_array() && c["sortie"].is_array());
    if let Some(c) = cached.as_ref().filter(|_| complete) {
        if !force && fresh(c["checkedAt"].as_u64().unwrap_or(0), now(), FRESH) {
            return Ok(c.clone());
        }
    }
    let info = match get(&format!("{DROPS}/info.json"), 15) {
        Ok(v) => v,
        Err(e) => return cached.ok_or(e),
    };
    let hash = info["hash"].as_str().unwrap_or("").to_string();
    let modified = info["modified"].as_u64().unwrap_or(0);
    if let Some(mut c) = cached.clone().filter(|_| complete) {
        if !hash.is_empty() && c["hash"].as_str() == Some(hash.as_str()) {
            // Saved without relic paths (WFCD's list failed then), or without the path of a relic
            // the tables drop (WFCD's list was read before it had a new Prime Access's relics, and
            // TennoScope finds relics by path): the drop tables are the same, so only the paths are
            // asked for again, once a check. The paths kept stay, the new ones are added. Failing
            // again, the copy stays as it is until the next check.
            if !c["paths"].as_object().is_some_and(|p| !p.is_empty()) || !paths_missing(&c).is_empty() {
                if let Some(paths) = get(WFCD_RELICS, 60).ok().map(|w| relic_paths(Some(&w))).filter(|p| !p.is_empty()) {
                    let mut all = c["paths"].as_object().cloned().unwrap_or_default();
                    all.extend(paths);
                    c["paths"] = Value::Object(all);
                }
                log_missing(&paths_missing(&c));
            }
            c["checkedAt"] = json!(now());
            let _ = crate::write_atomic(&path, &serde_json::to_vec(&c).unwrap_or_default(), false);
            return Ok(c);
        }
    }
    let fetched = (|| -> Result<Value, String> {
        let relics = get(&format!("{DROPS}/relics.json"), 60)?;
        let all = get(&format!("{DROPS}/all.slim.json"), 90)?;
        // Paths only matter for relics TennoScope doesn't know yet; without them the rest works.
        let wfcd = get(WFCD_RELICS, 60).ok();
        let mut out = compact(&relics, &all, wfcd.as_ref(), &hash, modified);
        // WFCD's list failing on a changed hash must not wipe the paths saved from it: they stay until its list answers.
        if wfcd.is_none() {
            if let Some(old) = cached.as_ref().and_then(|c| c["paths"].as_object()).filter(|p| !p.is_empty()) {
                out["paths"] = Value::Object(old.clone());
            }
        }
        Ok(out)
    })();
    // An answer with no relics, or relics but no relic drops (`all.slim.json` as `[]`, `{}` or an
    // error object, which would read as "every relic vaulted"), never replaces a copy that has
    // them. That copy stays as it was, old hash and all, checked now: the tables are asked for
    // again after the usual twelve hours, not at every call. With no such copy, an answer with
    // relics is what there is, and is kept as before.
    let kept_usable = cached.as_ref().is_some_and(usable);
    match fetched {
        Ok(v) if v["relics"].as_array().is_some_and(|a| !a.is_empty()) && (usable(&v) || !kept_usable) => {
            let _ = crate::write_atomic(&path, &serde_json::to_vec(&v).unwrap_or_default(), false);
            Ok(v)
        }
        Ok(_) if kept_usable => {
            log::warn!(target: "myorbiter::app", "relic tables: the drop tables came back with no relic drops; the copy kept from before stays");
            let mut c = cached.unwrap_or_default();
            c["checkedAt"] = json!(now());
            let _ = crate::write_atomic(&path, &serde_json::to_vec(&c).unwrap_or_default(), false);
            Ok(c)
        }
        Ok(_) => cached.ok_or_else(|| "The drop tables came back empty".to_string()),
        Err(e) => cached.ok_or(e),
    }
}

/// A copy (or a fresh read) with relics and somewhere they drop.
fn usable(c: &Value) -> bool {
    c["relics"].as_array().is_some_and(|a| !a.is_empty()) && c["drops"].as_object().is_some_and(|d| !d.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_check_stamped_in_the_future_is_old() {
        let t = 1_800_000_000;
        assert!(fresh(t, t, FRESH) && fresh(t, t + FRESH - 1, FRESH), "fresh for FRESH after the check");
        assert!(!fresh(t, t + FRESH, FRESH), "then old");
        // Stamped while the clock ran ahead, then set right: old at once, not fresh until real time catches up.
        assert!(!fresh(t + 1, t, FRESH), "a second ahead");
        assert!(!fresh(t + 30 * 24 * 3600, t, FRESH), "a month ahead");
    }

    /// Stands in for the four downloads. WFCD's relic list fails while `wfcd_down` is set; every
    /// address asked is noted.
    fn downloads<'a>(wfcd_down: &'a std::cell::Cell<bool>, asked: &'a std::cell::RefCell<Vec<String>>) -> impl Fn(&str, u64) -> Result<Value, String> + 'a {
        move |url: &str, _timeout: u64| {
            asked.borrow_mut().push(url.rsplit('/').next().unwrap_or(url).to_string());
            if url == format!("{DROPS}/info.json") {
                Ok(json!({ "hash": "h1", "modified": 1 }))
            } else if url == format!("{DROPS}/relics.json") {
                Ok(json!({ "relics": [{ "tier": "Lith", "relicName": "Z9", "state": "Intact", "rewards": [{ "itemName": "Forma Blueprint", "chance": 11.0, "rarity": "Uncommon" }] }] }))
            } else if url == format!("{DROPS}/all.slim.json") {
                Ok(json!([
                    { "place": "Earth/Cetus (<b>Level 5 - 15 Cetus Bounty</b>), Rotation A", "item": "50 Endo", "rarity": "Uncommon", "chance": 20.0 },
                    { "place": "Sorties", "item": "Forma", "rarity": "Rare", "chance": 2.5 },
                    { "place": "Mercury/Apollodorus (<b>Survival</b>), Rotation B", "item": "Lith Z9 Relic", "rarity": "Rare", "chance": 7.0 }
                ]))
            } else if url == WFCD_RELICS {
                if wfcd_down.get() {
                    Err(format!("{url}: timed out"))
                } else {
                    Ok(json!([{ "uniqueName": "/Lotus/Types/Game/Projections/T1VoidProjectionZ9Bronze", "name": "Lith Z9 Intact" }]))
                }
            } else {
                panic!("not one of the downloads: {url}")
            }
        }
    }

    /// A download larger than `MAX_BODY` ends in an error, and the copy on disk is used. Against a
    /// server on this machine.
    #[test]
    fn an_answer_over_the_limit_is_an_error() {
        let addr = crate::test_http::serve_padded(crate::MAX_BODY as usize + 2);
        assert!(get(&addr, 30).is_err());
        let (addr, served) = crate::test_http::serve_once(r#"{"hash": "h1"}"#);
        assert_eq!(get(&addr, 30).unwrap()["hash"], "h1");
        served.join().unwrap();
    }

    #[test]
    fn a_copy_saved_without_relic_paths_gets_them_at_the_next_check_though_the_hash_is_the_same() {
        let dir = std::env::temp_dir().join(format!("myorbiter-relic-paths-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let wfcd_down = std::cell::Cell::new(true);
        let asked = std::cell::RefCell::new(Vec::new());
        let first = relic_data_with(&dir, false, downloads(&wfcd_down, &asked)).unwrap();
        assert_eq!(first["paths"], json!({}), "WFCD's list failed: saved without paths");
        assert_eq!(cached(&dir).unwrap()["relics"], first["relics"]);
        // Within the twelve hours nothing is asked, as before.
        asked.borrow_mut().clear();
        assert_eq!(relic_data_with(&dir, false, downloads(&wfcd_down, &asked)).unwrap()["paths"], json!({}));
        assert!(asked.borrow().is_empty(), "{:?}", asked.borrow());
        // The next check, WFCD's list failing again: the copy is kept as it is, and only the paths were asked again.
        let again = relic_data_with(&dir, true, downloads(&wfcd_down, &asked)).unwrap();
        assert_eq!(again["paths"], json!({}));
        assert_eq!(again["relics"], first["relics"]);
        assert_eq!(*asked.borrow(), ["info.json", "Relics.json"]);
        // The next check with WFCD's list there: the drop tables haven't changed (same hash), the paths come.
        wfcd_down.set(false);
        asked.borrow_mut().clear();
        let checked = relic_data_with(&dir, true, downloads(&wfcd_down, &asked)).unwrap();
        assert_eq!(checked["paths"]["/Lotus/Types/Game/Projections/T1VoidProjectionZ9Bronze"], "Lith Z9 Intact");
        assert_eq!(checked["relics"], first["relics"]);
        assert_eq!(*asked.borrow(), ["info.json", "Relics.json"], "the drop tables aren't read again for it");
        assert_eq!(cached(&dir).unwrap()["paths"], checked["paths"], "and kept");
        // With the paths in, a check with the same hash asks for nothing more.
        asked.borrow_mut().clear();
        assert_eq!(relic_data_with(&dir, true, downloads(&wfcd_down, &asked)).unwrap()["paths"], checked["paths"]);
        assert_eq!(*asked.borrow(), ["info.json"]);
        let _ = fs::remove_dir_all(dir);
    }

    /// The drop tables change (a new hash) while WFCD's relic list is down: the paths saved from it stay.
    #[test]
    fn a_changed_hash_with_wfcd_down_keeps_the_saved_paths() {
        let dir = std::env::temp_dir().join(format!("myorbiter-relic-keep-paths-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let wfcd_down = std::cell::Cell::new(false);
        let asked = std::cell::RefCell::new(Vec::new());
        let first = relic_data_with(&dir, false, downloads(&wfcd_down, &asked)).unwrap();
        let path = "/Lotus/Types/Game/Projections/T1VoidProjectionZ9Bronze";
        assert_eq!(first["paths"][path], "Lith Z9 Intact");
        // New tables (another hash), WFCD's list failing: the paths stay in the answer and on disk.
        wfcd_down.set(true);
        let inner = downloads(&wfcd_down, &asked);
        let changed = relic_data_with(&dir, true, |url: &str, t: u64| if url == format!("{DROPS}/info.json") { Ok(json!({ "hash": "h2", "modified": 2 })) } else { inner(url, t) }).unwrap();
        assert_eq!(changed["hash"], "h2");
        assert_eq!(changed["paths"][path], "Lith Z9 Intact");
        assert_eq!(cached(&dir).unwrap()["paths"][path], "Lith Z9 Intact");
        let _ = fs::remove_dir_all(dir);
    }

    /// A folder of its own for one test, empty.
    fn scratch(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("myorbiter-relic-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// A copy without the time it was checked at.
    fn unstamped(c: &Value) -> Value {
        let mut c = c.clone();
        c.as_object_mut().map(|o| o.remove("checkedAt"));
        c
    }

    /// The drop tables change (a new hash) but `all.slim.json` answers with nothing usable: an empty
    /// list, an empty object, an error object, or rows with no relic drop in them. The copy kept
    /// from before stays, in the answer and on disk, checked now and with its old hash, so the
    /// tables are read again at the next check, twelve hours on. A good answer then is kept.
    #[test]
    fn a_drop_table_with_no_relic_drops_never_replaces_a_good_copy() {
        let dir = scratch("broken-all");
        let wfcd_down = std::cell::Cell::new(false);
        let asked = std::cell::RefCell::new(Vec::new());
        let first = relic_data_with(&dir, false, downloads(&wfcd_down, &asked)).unwrap();
        assert_eq!(first["drops"]["Lith Z9"][0]["chance"], 7.0);
        let broken = [
            json!([]),
            json!({}),
            json!({ "error": "Not Found" }),
            json!([{ "place": "Sorties", "item": "Forma", "rarity": "Rare", "chance": 2.5 }]),
        ];
        for answer in broken {
            let inner = downloads(&wfcd_down, &asked);
            let all = answer.clone();
            let got = relic_data_with(&dir, true, |url: &str, t: u64| {
                if url == format!("{DROPS}/info.json") {
                    Ok(json!({ "hash": "h2", "modified": 2 }))
                } else if url == format!("{DROPS}/all.slim.json") {
                    Ok(all.clone())
                } else {
                    inner(url, t)
                }
            })
            .unwrap();
            assert_eq!(unstamped(&got), unstamped(&first), "all.slim.json answered {answer}: the copy kept from before");
            assert_eq!(unstamped(&cached(&dir).unwrap()), unstamped(&first), "all.slim.json answered {answer}: kept as it was");
        }
        // Checked now: within the twelve hours nothing is asked again.
        asked.borrow_mut().clear();
        assert_eq!(unstamped(&relic_data_with(&dir, false, downloads(&wfcd_down, &asked)).unwrap()), unstamped(&first));
        assert!(asked.borrow().is_empty(), "{:?}", asked.borrow());
        // The next check reads the tables again (the hash kept is the old one), and a good answer is kept.
        let inner = downloads(&wfcd_down, &asked);
        let good = relic_data_with(&dir, true, |url: &str, t: u64| if url == format!("{DROPS}/info.json") { Ok(json!({ "hash": "h2", "modified": 2 })) } else { inner(url, t) }).unwrap();
        assert_eq!(*asked.borrow(), ["relics.json", "all.slim.json", "Relics.json"]);
        assert_eq!(good["hash"], "h2");
        assert_eq!(cached(&dir).unwrap()["hash"], "h2");
        let _ = fs::remove_dir_all(dir);
    }

    /// With no copy kept, an `all.slim.json` with no relic drops is handled as it always was: the
    /// answer is what there is, so it's returned and written, and the next call reads the tables
    /// again rather than holding it for twelve hours.
    #[test]
    fn a_drop_table_with_no_relic_drops_and_no_copy_is_used_and_read_again() {
        let dir = scratch("broken-all-first");
        let wfcd_down = std::cell::Cell::new(false);
        let asked = std::cell::RefCell::new(Vec::new());
        let get = |url: &str, t: u64| if url == format!("{DROPS}/all.slim.json") { Ok(json!([])) } else { downloads(&wfcd_down, &asked)(url, t) };
        let first = relic_data_with(&dir, false, get).unwrap();
        assert_eq!((first["relics"].as_array().map(Vec::len), first["drops"].clone()), (Some(1), json!({})));
        assert_eq!(cached(&dir).unwrap()["drops"], json!({}), "written, as before");
        asked.borrow_mut().clear();
        relic_data_with(&dir, false, get).unwrap();
        assert_eq!(*asked.borrow(), ["info.json", "relics.json", "Relics.json"], "read again at the next call");
        let _ = fs::remove_dir_all(dir);
    }

    /// The bounty rows' wording changes so that no Cetus tier is read: the copy still holds for its
    /// twelve hours, and a check with the same hash asks only `info.json`, not the 7 MB again.
    #[test]
    fn a_copy_with_no_cetus_bounty_still_holds() {
        let dir = scratch("no-cetus");
        let wfcd_down = std::cell::Cell::new(false);
        let asked = std::cell::RefCell::new(Vec::new());
        let inner = downloads(&wfcd_down, &asked);
        let get = |url: &str, t: u64| {
            if url == format!("{DROPS}/all.slim.json") {
                Ok(json!([
                    { "place": "Earth/Plains of Eidolon (<b>Tier 1 Ostron Job</b>), Rotation A", "item": "50 Endo", "rarity": "Uncommon", "chance": 20.0 },
                    { "place": "Sorties", "item": "Forma", "rarity": "Rare", "chance": 2.5 },
                    { "place": "Mercury/Apollodorus (<b>Survival</b>), Rotation B", "item": "Lith Z9 Relic", "rarity": "Rare", "chance": 7.0 }
                ]))
            } else {
                inner(url, t)
            }
        };
        let first = relic_data_with(&dir, false, &get).unwrap();
        assert_eq!(first["bounties"], json!([]), "no tier read from the new wording");
        asked.borrow_mut().clear();
        assert_eq!(relic_data_with(&dir, false, &get).unwrap(), first);
        assert!(asked.borrow().is_empty(), "within the twelve hours nothing is asked: {:?}", asked.borrow());
        relic_data_with(&dir, true, &get).unwrap();
        assert_eq!(*asked.borrow(), ["info.json"], "the same hash: the tables aren't read again");
        let _ = fs::remove_dir_all(dir);
    }

    /// The tables changed before WFCD's relic list had a new relic: saved with the other paths but
    /// not its own. The next check (same tables) asks WFCD's list again, once, until it has it; a
    /// copy with every dropped relic's path asks nothing more. Requiem Eterna, which WFCD names
    /// without a refinement, counts as having its path.
    #[test]
    fn a_relic_the_tables_drop_without_a_path_gets_it_at_the_next_check() {
        let dir = std::env::temp_dir().join(format!("myorbiter-relic-new-path-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let wfcd_has_new = std::cell::Cell::new(false);
        let asked = std::cell::RefCell::new(Vec::<String>::new());
        let get = |url: &str, _timeout: u64| -> Result<Value, String> {
            asked.borrow_mut().push(url.rsplit('/').next().unwrap_or(url).to_string());
            let reward = json!([{ "itemName": "Forma Blueprint", "chance": 11.0, "rarity": "Uncommon" }]);
            if url == format!("{DROPS}/info.json") {
                Ok(json!({ "hash": "h1", "modified": 1 }))
            } else if url == format!("{DROPS}/relics.json") {
                Ok(json!({ "relics": [
                    { "tier": "Lith", "relicName": "Z9", "state": "Intact", "rewards": reward },
                    { "tier": "Lith", "relicName": "M11", "state": "Intact", "rewards": reward },
                    { "tier": "Requiem", "relicName": "ETERNA", "state": "Intact", "rewards": reward }
                ] }))
            } else if url == format!("{DROPS}/all.slim.json") {
                Ok(json!([
                    { "place": "Earth/Cetus (<b>Level 5 - 15 Cetus Bounty</b>), Rotation A", "item": "50 Endo", "rarity": "Uncommon", "chance": 20.0 },
                    { "place": "Sorties", "item": "Forma", "rarity": "Rare", "chance": 2.5 },
                    { "place": "Mercury/Apollodorus (<b>Survival</b>), Rotation B", "item": "Lith Z9 Relic", "rarity": "Rare", "chance": 7.0 },
                    { "place": "Perita (<b>Survival</b>), Rotation B", "item": "Lith M11 Relic", "rarity": "Rare", "chance": 7.0 },
                    { "place": "Kuva Flood", "item": "Requiem Eterna Relic", "rarity": "Rare", "chance": 5.0 }
                ]))
            } else if url == WFCD_RELICS {
                let mut list = vec![
                    json!({ "uniqueName": "/Lotus/Types/Game/Projections/T1VoidProjectionZ9Bronze", "name": "Lith Z9 Intact" }),
                    json!({ "uniqueName": "/Lotus/Types/Game/Projections/T5VoidProjectionImmortalOmniA", "name": "Requiem Eterna Relic" }),
                ];
                if wfcd_has_new.get() {
                    list.push(json!({ "uniqueName": "/Lotus/Types/Game/Projections/T1VoidProjectionMagPrimeABronze", "name": "Lith M11 Intact" }));
                }
                Ok(Value::Array(list))
            } else {
                panic!("not one of the downloads: {url}")
            }
        };
        let first = relic_data_with(&dir, false, &get).unwrap();
        assert_eq!(*asked.borrow(), ["info.json", "relics.json", "all.slim.json", "Relics.json"]);
        assert!(first["paths"].as_object().unwrap().values().all(|n| n != "Lith M11 Intact"), "WFCD's list didn't have it yet");
        assert_eq!(paths_missing(&first), ["Lith M11"]);
        // The next check, WFCD's list still without it: asked again (the tables not), the copy as it was.
        asked.borrow_mut().clear();
        let again = relic_data_with(&dir, true, &get).unwrap();
        assert_eq!(*asked.borrow(), ["info.json", "Relics.json"]);
        assert_eq!(again["paths"], first["paths"]);
        // WFCD's list has it now: the next check adds its path, and keeps the others.
        wfcd_has_new.set(true);
        asked.borrow_mut().clear();
        let checked = relic_data_with(&dir, true, &get).unwrap();
        assert_eq!(*asked.borrow(), ["info.json", "Relics.json"], "the drop tables aren't read again for it");
        assert_eq!(checked["paths"]["/Lotus/Types/Game/Projections/T1VoidProjectionMagPrimeABronze"], "Lith M11 Intact");
        assert_eq!(checked["paths"]["/Lotus/Types/Game/Projections/T1VoidProjectionZ9Bronze"], "Lith Z9 Intact");
        assert_eq!(checked["relics"], first["relics"]);
        assert_eq!(cached(&dir).unwrap()["paths"], checked["paths"], "and kept");
        // Every relic the tables drop has its path (Requiem Eterna by its own name): nothing more is asked.
        assert!(paths_missing(&checked).is_empty());
        asked.borrow_mut().clear();
        relic_data_with(&dir, true, &get).unwrap();
        assert_eq!(*asked.borrow(), ["info.json"]);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn compact_names_relics_and_groups_drops() {
        let relics = json!({ "relics": [
            { "tier": "Lith", "relicName": "A13", "state": "Radiant", "rewards": [{ "itemName": "Steflos Prime Receiver", "chance": 10.0, "rarity": "Rare" }] },
            { "tier": "Requiem", "relicName": "ETERNA", "state": "Intact", "rewards": [{ "itemName": "Lohk", "chance": 9.5, "rarity": "Rare" }] },
            { "tier": "Requiem", "state": "Intact", "rewards": [] }
        ]});
        let all = json!([
            { "place": "Mercury/Apollodorus (<b>Survival</b>), Rotation B", "item": "Lith A13 Relic", "rarity": "Rare", "chance": 7.69 },
            { "place": "Void/Mot (<b>Survival</b>), Rotation C", "item": "Lith A13 Relic", "rarity": "Uncommon", "chance": 12.5 },
            { "place": "Void/Mot (<b>Survival</b>), Rotation C", "item": "Lith A13 Relic (Radiant)", "rarity": "Rare", "chance": 1.0 },
            { "place": "Somewhere", "item": "Forma Blueprint", "rarity": "Common", "chance": 50.0 },
            { "place": "Somewhere (Radiant)", "item": "Forma Blueprint (Radiant)", "rarity": "Common", "chance": 50.0 },
            { "place": "Steel Path Rewards", "item": "Axi B2 Relic (Radiant)", "rarity": "Rare", "chance": 3.0 },
            { "place": "Steel Path Rewards", "item": "Axi B2 Relic (Flawless)", "rarity": "Rare", "chance": 4.0 }
        ]);
        let wfcd = json!([{ "uniqueName": "/Lotus/Types/Game/Projections/T1VoidProjectionSteflosPrimeABronze", "name": "Lith A13 Intact" }]);
        let v = compact(&relics, &all, Some(&wfcd), "h", 1);
        let names: Vec<&str> = v["relics"].as_array().unwrap().iter().map(|r| r["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["Lith A13 Radiant", "Requiem Eterna Intact"]);
        let drops = v["drops"]["Lith A13"].as_array().unwrap();
        assert_eq!(drops.len(), 2, "a refined copy at a place the intact one drops adds nothing");
        assert_eq!(drops[0]["location"], "Void/Mot (Survival), Rotation C", "best chance first, markup gone");
        assert_eq!(drops[0]["chance"], 12.5);
        assert!(v["drops"].get("Forma Blueprint").is_none());
        assert!(drops.iter().all(|d| !d["location"].as_str().unwrap().contains("(Radiant)")), "the intact rows keep their places");
        // A relic the tables give only refined still drops there: once a place (its first row there),
        // and the place names the refinement, so its chance isn't read as an intact relic's.
        let axi = v["drops"]["Axi B2"].as_array().unwrap();
        assert_eq!(axi.len(), 1);
        assert_eq!((axi[0]["location"].as_str(), axi[0]["chance"].as_f64()), (Some("Steel Path Rewards (Radiant)"), Some(3.0)));
        assert!(v["drops"].get("Axi B2 Relic").is_none() && v["drops"].get("Axi B2 Relic (Radiant)").is_none());
        assert_eq!(v["sortie"], json!([]));
        let sorties = json!([{ "place": "Sorties", "item": "Forma", "rarity": "Rare", "chance": 2.5 }, { "place": "Sorties", "item": "4000 Endo", "rarity": "Uncommon", "chance": 12.0 }]);
        let s = sortie(&sorties);
        assert_eq!(s[0]["name"], "4000 Endo", "best chance first");
        assert_eq!(s.len(), 2);
        assert_eq!(v["paths"]["/Lotus/Types/Game/Projections/T1VoidProjectionSteflosPrimeABronze"], "Lith A13 Intact");
    }

    #[test]
    fn bounties_group_by_place_and_tier() {
        let all = json!([
            { "place": "Zariman Ten Zero (<b>Level  60 - 65 Zariman Bounty</b>), Rotation C", "item": "1000 Endo", "rarity": "Uncommon", "chance": 20.34 },
            { "place": "Zariman Ten Zero (<b>Level  50 - 55 Zariman Bounty</b>), Rotation C", "item": "Aya", "rarity": "Rare", "chance": 8.7 },
            { "place": "Zariman Ten Zero (<b>Level  50 - 55 Zariman Bounty</b>), Rotation C", "item": "500 Endo", "rarity": "Uncommon", "chance": 17.39 },
            { "place": "Höllvania (<b>Level  55 - 60 WF1999 Bounty</b>), Rotation C", "item": "Ayatan Anasa", "rarity": "Rare", "chance": 5.0 },
            { "place": "Earth/Cetus (<b>Level 5 - 15 Cetus Bounty</b>), Rotation A", "item": "50 Endo", "rarity": "Uncommon", "chance": 20.0 },
            { "place": "Earth/Cetus (<b>Level 5 - 15 Cetus Bounty</b>), Rotation C", "item": "Vitality", "rarity": "Uncommon", "chance": 20.0 },
            { "place": "Deimos/Cambion Drift (<b>Level 30 - 40 Isolation Vault</b>), Rotation A", "item": "Fass Residue", "rarity": "Common", "chance": 20.0 },
            { "place": "Deimos/Cambion Drift (<b>Level 30 - 40 Arcana Isolation Vault</b>), Rotation A", "item": "Theorem Demulcent", "rarity": "Rare", "chance": 2.0 }
        ]);
        let b = bounties(&all);
        let tiers: Vec<(String, String)> = b.as_array().unwrap().iter().map(|t| (t["place"].as_str().unwrap().into(), t["level"].as_str().unwrap().into())).collect();
        let want = [("cetus", "5 - 15"), ("cetus", "5 - 15"), ("hex", "55 - 60"), ("vault", "30 - 40"), ("zariman", "50 - 55"), ("zariman", "60 - 65")];
        assert_eq!(tiers, want.map(|(p, l)| (p.to_string(), l.to_string())));
        assert_eq!((b[0]["rotation"].as_str(), b[1]["rotation"].as_str()), (Some("A"), Some("C")), "each of the three tables apart");
        assert_eq!(b[1]["rewards"][0]["name"], "Vitality");
        assert_eq!(b[4]["rewards"][0]["name"], "500 Endo", "best chance first");
        assert_eq!(b[3]["rewards"].as_array().unwrap().len(), 1, "not the vault's Arcana table");
    }

    /// Reads the real tables (network): `cargo test -p myorbiter relicdata -- --ignored`.
    #[test]
    #[ignore]
    fn live_tables() {
        let dir = std::env::temp_dir().join(format!("myorbiter-relic-test-{}", now()));
        let v = relic_data(&dir, true).expect("read");
        let relics = v["relics"].as_array().unwrap();
        assert!(relics.len() > 3000, "{} relics", relics.len());
        assert!(v["drops"].as_object().unwrap().len() > 20);
        assert!(v["paths"].as_object().unwrap().len() > 3000);
        eprintln!("{} relic entries, {} that drop, {} paths", relics.len(), v["drops"].as_object().unwrap().len(), v["paths"].as_object().unwrap().len());
        // A second call is served from the cache.
        let again = relic_data(&dir, false).expect("cached");
        assert_eq!(again["checkedAt"], v["checkedAt"]);
        let _ = fs::remove_dir_all(dir);
    }
}
