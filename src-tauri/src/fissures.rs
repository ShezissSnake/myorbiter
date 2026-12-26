//! Void fissures, Baro, Varzia, the Sortie, bounties, the open worlds' clocks, invasions, Darvo's
//! deal, Nightwave, the Circuit's week and events straight from the game's own worldstate (api.warframe.com), for when
//! api.warframestat.us can't answer: it was down for hours on 1 Nov 2026 ("WorldState Not
//! Found"), and Home then showed no fissures at all. The game's file names nodes and mission types
//! by their internal ids ("SolNode125", "MT_DEFENSE"); WFCD's node and mission-type tables turn
//! those into what the API would have said, so the page can't tell the difference. The tables are
//! kept a week in MyOrbiter's config folder; a place or mission they lack has the two that name
//! those read again sooner (`name_places`, which the API's answers go through too).
use serde_json::{json, Map, Value};
use std::fs;
use std::path::Path;
use crate::tablecache::{fresh, now};

/// The game's worldstate: where the game reads it now, then the older address it was served from.
/// (content.warframe.com/dynamic answered 404 on 1 Nov 2026.)
const WORLDSTATE: [&str; 2] = ["https://api.warframe.com/cdn/worldState.php", "https://content.warframe.com/dynamic/worldState.php"];
const NODES: &str = "https://raw.githubusercontent.com/WFCD/warframe-worldstate-data/master/data/solNodes.json";
const MISSIONS: &str = "https://raw.githubusercontent.com/WFCD/warframe-worldstate-data/master/data/missionTypes.json";
const SORTIES: &str = "https://raw.githubusercontent.com/WFCD/warframe-worldstate-data/master/data/sortieData.json";
const LANGUAGES: &str = "https://raw.githubusercontent.com/WFCD/warframe-worldstate-data/master/data/languages.json";
const TABLES: &str = "worldstate-tables.json";
const TABLES_FRESH: u64 = 7 * 24 * 3600;
/// How long a name the kept tables lack waits before they are read for it again.
const MISSING_AGAIN: u64 = 3 * 3600;

/// The tables and the worldstate itself, each given up after 20 s.
fn get(url: &str) -> Result<Value, String> {
    crate::tablecache::get(url, 20)
}

/// WFCD's node and mission-type tables, from the cache while it's under a week old.
fn tables(dir: &Path) -> Result<Value, String> {
    tables_with(dir, get)
}

/// `tables`, with `get` for each download.
fn tables_with(dir: &Path, get: impl Fn(&str) -> Result<Value, String>) -> Result<Value, String> {
    let path = dir.join(TABLES);
    let cached: Option<Value> = fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok());
    if let Some(c) = &cached {
        // A copy saved without the sortie table or the bounty names (they failed to download, or
        // it's from before bounties, or the other names, were read) is read again next time.
        if fresh(c["at"].as_u64().unwrap_or(0), now(), TABLES_FRESH) && c["sorties"]["bosses"].is_object() && c["jobs"].is_object() && c["names"].is_object() {
            return Ok(c.clone());
        }
    }
    // Node and mission-type tables that answer with nothing usable (`{}`, a list, an error object)
    // never replace a copy that has them: it stays as it was, checked now. With no such copy, what
    // came is what there is, and is kept as before.
    let kept_usable = cached.as_ref().is_some_and(|c| named(&c["nodes"]) && named(&c["missions"]));
    match (get(NODES), get(MISSIONS)) {
        (Ok(nodes), Ok(missions)) if (named(&nodes) && named(&missions)) || !kept_usable => {
            // A part whose download fails, or answers with nothing in it, is carried over from the
            // copy on disk, so a whole copy is never replaced by a partial one. Without one to
            // carry from, the rest still works: the sortie table only names bosses and conditions.
            let kept = |part: &str| cached.as_ref().map(|c| c[part].clone()).filter(Value::is_object);
            let sorties = get(SORTIES).ok();
            let sorties = sorties.clone().filter(|s| s["bosses"].as_object().is_some_and(|b| !b.is_empty())).or_else(|| kept("sorties")).or(sorties).unwrap_or_else(|| json!({}));
            // The bounties' names from the language table, and apart from them everything else's.
            let languages = get(LANGUAGES).ok();
            let part = |read: Option<Value>, name: &str| read.clone().filter(|j| j.as_object().is_some_and(|o| !o.is_empty())).or_else(|| kept(name)).or(read).unwrap_or(Value::Null);
            let jobs = part(languages.as_ref().map(job_names), "jobs");
            let names = part(languages.as_ref().map(other_names), "names");
            let tasks = part(languages.as_ref().map(task_words), "tasks");
            let v = json!({ "at": now(), "nodes": nodes, "missions": missions, "sorties": sorties, "jobs": jobs, "names": names, "tasks": tasks });
            let _ = fs::create_dir_all(dir);
            let _ = crate::write_atomic(&path, &serde_json::to_vec(&v).unwrap_or_default(), false);
            Ok(v)
        }
        // Checked now: asked for again in a week, as a copy that was read.
        (Ok(_), Ok(_)) => {
            log::warn!(target: "myorbiter::app", "worldstate tables: the node or mission-type table came back empty; the copy kept from before stays");
            let mut c = cached.unwrap_or_default();
            c["at"] = json!(now());
            let _ = crate::write_atomic(&path, &serde_json::to_vec(&c).unwrap_or_default(), false);
            Ok(c)
        }
        // A file with no places in it (`name_places` notes there when it asked) is no copy.
        (Err(e), _) | (_, Err(e)) => cached.filter(|c| c["nodes"].is_object()).ok_or(e),
    }
}

/// Puts names in place of the game's ids for places, missions, factions, bosses and the Sortie's
/// conditions in the fissures, alerts, invasions, events, Sortie, Archon Hunt and Archimedeas, and
/// for where Baro is, whichever source they came from: the API too answers with the id
/// ("TauNode156", "Convoy_defense") for what its own tables lack, and with a plain word for a
/// mission of one word ("Evacuation", the game's Defection). From the kept tables; for a place or
/// mission they lack, WFCD's two are read again, at most once in `MISSING_AGAIN`. What still has no
/// name is said in plain words. Each fissure also gets the words its mission had without a name
/// (`missionWords`), for alerts saved under them.
pub fn name_places(dir: Option<&Path>, out: &mut Map<String, Value>) {
    name_places_with(dir, out, now(), get)
}

/// `name_places` at `now`, with `get` for each download.
fn name_places_with(dir: Option<&Path>, out: &mut Map<String, Value>, now: u64, get: impl Fn(&str) -> Result<Value, String>) {
    let mut t = json!({});
    if let Some(dir) = dir {
        // Read even when nothing looks like an id: a one-word mission can only be told by the table.
        let path = dir.join(TABLES);
        t = fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok()).filter(Value::is_object).unwrap_or(t);
        let within = |k: &str| fresh(t[k].as_u64().unwrap_or(0), now, MISSING_AGAIN);
        if put_names(out, &t, false) && !within("at") && !within("asked") {
            // Noted whether or not they answer: a download that fails isn't tried on every read.
            t["asked"] = json!(now);
            if let (Ok(nodes), Ok(missions)) = (get(NODES), get(MISSIONS)) {
                if named(&nodes) && named(&missions) {
                    t["nodes"] = nodes;
                    t["missions"] = missions;
                }
            }
            let _ = fs::create_dir_all(dir);
            let _ = crate::write_atomic(&path, &serde_json::to_vec(&t).unwrap_or_default(), false);
        }
    }
    put_names(out, &t, true);
    for f in out.get_mut("fissures").and_then(Value::as_array_mut).into_iter().flatten().filter_map(Value::as_object_mut) {
        let before = f.get("missionType").and_then(Value::as_str).map(|m| words_before(&t["missions"], m)).unwrap_or_default();
        if !before.is_empty() {
            f.insert("missionWords".into(), json!(before));
        }
    }
}

/// Whether `word` is a mission's name in WFCD's table `missions`.
fn is_mission(missions: &Value, word: &str) -> bool {
    missions.as_object().is_some_and(|m| m.values().any(|e| e["value"] == word))
}

/// What the mission `name` was called while its key had no name ("MT_CONVOY_DEFENSE": "Convoy
/// defense"), where that isn't its name now, nor another mission's.
fn words_before(missions: &Value, name: &str) -> Vec<String> {
    let keys = missions.as_object().into_iter().flatten().filter(|(_, e)| e["value"] == name);
    keys.filter_map(|(k, _)| k.strip_prefix("MT_")).map(mission_words).filter(|w| !is_mission(missions, w)).collect()
}

/// "CONVOY_DEFENSE" → "Convoy defense".
fn mission_words(key: &str) -> String {
    capital(&key.replace('_', " ").to_lowercase())
}

/// One of the game's own ids rather than a name: "TauNode156", "MercuryHUB", "MT_DEFENSE",
/// "/Lotus/Types/Keys/…". Names are words; those of one word have no digit or capital inside.
fn is_id(s: &str) -> bool {
    let inner = s.as_bytes().windows(2).any(|w| w[0].is_ascii_lowercase() && w[1].is_ascii_uppercase());
    !s.contains(char::is_whitespace) && (s.contains(['/', '_']) || s.bytes().all(|b| b.is_ascii_alphanumeric()) && (inner || s.bytes().any(|b| b.is_ascii_digit())))
}

/// Names from the tables `t` for every id `name_places` covers; with `last`, plain words for those
/// `t` lacks. Whether a place or mission is without a name in `t`.
fn put_names(out: &mut Map<String, Value>, t: &Value, last: bool) -> bool {
    let mut lacking = false;
    let lists = [("fissures", ""), ("alerts", ""), ("invasions", ""), ("events", ""), ("sortie", "/variants"), ("sortie", "/missions"), ("archonHunt", "/missions")];
    for (part, at) in lists {
        for x in out.get_mut(part).and_then(|p| p.pointer_mut(at)).and_then(Value::as_array_mut).into_iter().flatten() {
            let x = if part == "alerts" { x.get_mut("mission") } else { Some(x) };
            let Some(x) = x.and_then(Value::as_object_mut) else { continue };
            lacking |= put_names_in(x, t, last);
            for side in ["attacker", "defender"] {
                if let Some(s) = x.get_mut(side).and_then(Value::as_object_mut) {
                    lacking |= put_names_in(s, t, last);
                }
            }
        }
    }
    for a in out.get_mut("archimedeas").and_then(Value::as_array_mut).into_iter().flatten() {
        for m in a.get_mut("missions").and_then(Value::as_array_mut).into_iter().flatten().filter_map(Value::as_object_mut) {
            lacking |= put_names_in(m, t, last);
        }
    }
    if let Some(place) = out.get_mut("voidTrader").and_then(|b| b.get_mut("location")) {
        if let Some(id) = place.as_str().filter(|p| is_id(p)) {
            let known = t["nodes"][id]["value"].as_str().filter(|n| !is_id(n));
            lacking |= known.is_none();
            if let Some(n) = known.or(last.then_some("New place")) {
                *place = json!(n);
            }
        }
    }
    // Bosses are in a table of their own, which isn't read again early for them: not `lacking`. The
    // key in words would often be another name ("SORTIE_BOSS_INFALAD": Mutalist Alad V).
    for part in ["sortie", "archonHunt"] {
        let Some(boss) = out.get_mut(part).and_then(|p| p.get_mut("boss")) else { continue };
        if let Some(id) = boss.as_str().filter(|b| is_id(b)) {
            let key = format!("SORTIE_BOSS_{}", id.strip_prefix("SORTIE_BOSS_").unwrap_or(id).to_uppercase());
            let known = t["sorties"]["bosses"][key]["name"].as_str().filter(|n| !is_id(n));
            if let Some(n) = known.or(last.then_some("Unknown boss")) {
                *boss = json!(n);
            }
        }
    }
    // The Sortie's conditions are in the bosses' file, so likewise not `lacking`. The key in words
    // would leave open what it does ("SORTIE_MODIFIER_IMPACT": Enemy Physical Enhancement: Impact).
    for v in out.get_mut("sortie").and_then(|s| s.get_mut("variants")).and_then(Value::as_array_mut).into_iter().flatten().filter_map(Value::as_object_mut) {
        if let Some(id) = v.get("modifier").and_then(Value::as_str).filter(|m| is_id(m)) {
            let known = t["sorties"]["modifierTypes"][id].as_str().filter(|n| !is_id(n));
            if let Some(n) = known.or(last.then_some("Unknown condition")) {
                v.insert("modifier".into(), json!(n));
            }
        }
        if v.get("modifierDescription").and_then(Value::as_str).is_some_and(is_id) {
            v.insert("modifierDescription".into(), json!(""));
        }
    }
    lacking
}

/// `put_names` for one mission: its place, what is done there and who is fought.
fn put_names_in(x: &mut Map<String, Value>, t: &Value, last: bool) -> bool {
    let id = |v: Option<&Value>| v.and_then(Value::as_str).filter(|s| is_id(s)).map(str::to_string);
    let name = |v: &Value| v.as_str().filter(|s| !is_id(s)).map(str::to_string);
    let mut lacking = false;
    if let Some(node) = id(x.get("node")) {
        let known = name(&t["nodes"][&node]["value"]);
        // The API gives the place's id for its enemy as well; the game's file has no enemy for it.
        if (known.is_some() || last) && x.get("enemy").and_then(Value::as_str).is_some_and(|e| e.is_empty() || e == node) {
            x.insert("enemy".into(), json!(name(&t["nodes"][&node]["enemy"]).unwrap_or_default()));
        }
        lacking |= known.is_none();
        if let Some(n) = known.or(last.then(|| "New place".into())) {
            x.insert("node".into(), json!(n));
        }
    }
    let mission_name = |key: &str| name(&t["missions"][format!("MT_{}", key.to_uppercase())]["value"]);
    for field in ["missionType", "type"] {
        let Some(key) = id(x.get(field)) else {
            // One word: a name, or a key the API had no name for ("Evacuation"). In the table neither
            // way, it may still be a name (a storm's "Skirmish" is its place's), so it isn't `lacking`.
            let word = x.get(field).and_then(Value::as_str).filter(|w| !w.contains(char::is_whitespace) && !is_mission(&t["missions"], w));
            if let Some(n) = word.and_then(mission_name) {
                x.insert(field.into(), json!(n));
            }
            continue;
        };
        // "MT_CONVOY_DEFENSE", which the API writes "Convoy_defense"; without either, the place's id.
        let mission = key.contains('_');
        let bare = key.strip_prefix("MT_").unwrap_or(&key);
        let known = if mission { mission_name(bare) } else { name(&t["nodes"][&key]["type"]) };
        lacking |= known.is_none();
        if let Some(n) = known.or(last.then(|| if mission { mission_words(bare) } else { "Unknown".into() })) {
            x.insert(field.into(), json!(n));
        }
    }
    // WFCD's faction names aren't among the tables read here: the key in words ("FC_NEW_FOE").
    if let Some(key) = x.get("faction").and_then(Value::as_str).and_then(|f| f.strip_prefix("FC_")) {
        let words: Vec<String> = key.to_lowercase().split('_').map(capital).collect();
        x.insert("faction".into(), json!(words.join(" ")));
    }
    lacking
}

/// "convoy defense" → "Convoy defense".
fn capital(words: &str) -> String {
    let mut c = words.chars();
    c.next().map_or_else(String::new, |f| f.to_uppercase().chain(c).collect())
}

/// A WFCD table keyed by id (`solNodes.json`, `missionTypes.json`): an object with at least one
/// entry that has a name (`{"SolNode1": {"value": "…"}}`).
fn named(table: &Value) -> bool {
    table.as_object().is_some_and(|t| t.values().any(|e| e["value"].is_string()))
}

/// The bounties' names from WFCD's language table, by their lowercased job path.
fn job_names(languages: &Value) -> Value {
    let names: Map<String, Value> = languages
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(k, _)| k.contains("/jobs/"))
        .filter_map(|(k, v)| Some((k.clone(), json!(v["value"].as_str()?))))
        .collect();
    Value::Object(names)
}

/// Everything else's names from WFCD's language table (rewards, Darvo's items, Nightwave's
/// challenges, events), by their lowercased path.
fn other_names(languages: &Value) -> Value {
    by_path(languages, "value", |k| !k.contains("/jobs/"))
}

/// What each Nightwave challenge asks for, by its lowercased path.
fn task_words(languages: &Value) -> Value {
    by_path(languages, "desc", |k| k.contains("/challenges/seasons/"))
}

/// One field of the language table by lowercased path. Some of its keys keep their capitals; where
/// it has a path both ways, the lowercase one is what the API goes by.
fn by_path(languages: &Value, field: &str, wanted: impl Fn(&str) -> bool) -> Value {
    let mut out = Map::new();
    for (k, v) in languages.as_object().into_iter().flatten() {
        let low = k.to_lowercase();
        let Some(text) = v[field].as_str().filter(|_| wanted(&low)) else { continue };
        if low == *k || !out.contains_key(&low) {
            out.insert(low, json!(text));
        }
    }
    Value::Object(out)
}

/// `{"$date": {"$numberLong": "1700000000000"}}` (or a plain number) as milliseconds.
fn millis(v: &Value) -> Option<i64> {
    let d = &v["$date"];
    d["$numberLong"].as_str().and_then(|s| s.parse().ok()).or_else(|| d.as_i64()).or_else(|| v.as_i64())
}

/// Milliseconds since 1970 as the API writes times: "2026-11-01T00:39:02.000Z".
fn iso(ms: i64) -> String {
    let secs = ms.div_euclid(1000);
    let day = crate::civil_day(secs.div_euclid(86_400));
    let t = secs.rem_euclid(86_400);
    format!("{day}T{:02}:{:02}:{:02}.{:03}Z", t / 3600, t % 3600 / 60, t % 60, ms.rem_euclid(1000))
}

const TIERS: [(&str, &str, u64); 6] = [("VoidT1", "Lith", 1), ("VoidT2", "Meso", 2), ("VoidT3", "Neo", 3), ("VoidT4", "Axi", 4), ("VoidT5", "Requiem", 5), ("VoidT6", "Omnia", 6)];

/// The game's fissures and Void Storms in api.warframestat.us's shape.
pub fn parse(ws: &Value, nodes: &Value, missions: &Value) -> Vec<Value> {
    let mut out = Vec::new();
    let lists = [(ws["ActiveMissions"].as_array(), false), (ws["VoidStorms"].as_array(), true)];
    for (list, storm) in lists {
        for m in list.into_iter().flatten() {
            let tier_key = m["Modifier"].as_str().or_else(|| m["ActiveMissionTier"].as_str()).unwrap_or("");
            // A tier the game adds is kept by its own key, numbered 0, so the board shows it rather
            // than leaving the fissure out. No key at all is no fissure.
            if tier_key.is_empty() {
                continue;
            }
            let (tier, num) = TIERS.iter().find(|(k, _, _)| *k == tier_key).map_or((tier_key, 0), |(_, t, n)| (*t, *n));
            let (Some(node_id), Some(expiry)) = (m["Node"].as_str(), millis(&m["Expiry"])) else { continue };
            let node = &nodes[node_id];
            // What the tables lack keeps the game's id, for `name_places` to look up or put in words.
            let mission = m["MissionType"].as_str().map(|t| missions[t]["value"].as_str().unwrap_or(t)).or_else(|| node["type"].as_str()).unwrap_or(node_id);
            let id = m["_id"]["$oid"].as_str().or_else(|| m["_id"]["$id"].as_str()).map(str::to_string).unwrap_or_else(|| format!("{node_id}{expiry}"));
            let mut f = Map::new();
            f.insert("id".into(), json!(id));
            f.insert("node".into(), json!(node["value"].as_str().unwrap_or(node_id)));
            f.insert("missionType".into(), json!(mission));
            f.insert("enemy".into(), json!(node["enemy"].as_str().unwrap_or("")));
            f.insert("tier".into(), json!(tier));
            f.insert("tierNum".into(), json!(num));
            f.insert("isStorm".into(), json!(storm));
            f.insert("isHard".into(), json!(m["Hard"].as_bool().unwrap_or(false)));
            f.insert("expiry".into(), json!(iso(expiry)));
            if let Some(a) = millis(&m["Activation"]) {
                f.insert("activation".into(), json!(iso(a)));
            }
            out.push(Value::Object(f));
        }
    }
    out
}

/// A trader's visit (`VoidTraders` for Baro, `PrimeVaultTraders` for Varzia) in the API's shape:
/// where and when, and the stock by store path with its two prices (ducats and credits for Baro;
/// Regal Aya and Aya for Varzia, which the API also calls ducats and credits).
fn trader(t: &Value, nodes: &Value) -> Option<Value> {
    let activation = millis(&t["Activation"])?;
    let expiry = millis(&t["Expiry"])?;
    let node = t["Node"].as_str().unwrap_or("");
    let inventory: Vec<Value> = t["Manifest"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|x| {
            let path = x["ItemType"].as_str()?;
            let item = words(path.rsplit('/').next().unwrap_or(path));
            Some(json!({ "uniqueName": path, "item": item, "ducats": x["PrimePrice"].as_u64(), "credits": x["RegularPrice"].as_u64() }))
        })
        .collect();
    Some(json!({ "activation": iso(activation), "expiry": iso(expiry), "location": nodes[node]["value"].as_str().unwrap_or(node), "inventory": inventory }))
}

/// A store name split into words as the API writes the ones it can't name: "EvilBaroArmourA" →
/// "Evil Baro Armour A", "MPVNidusPrimeSinglePack" → "MPV Nidus Prime Single Pack". The page shows
/// the catalog's name instead wherever it knows the item.
fn words(name: &str) -> String {
    let c: Vec<char> = name.chars().collect();
    let mut out = String::new();
    for (i, &ch) in c.iter().enumerate() {
        let starts = i > 0 && ch.is_uppercase() && (c[i - 1].is_lowercase() || c[i - 1].is_ascii_digit() || (c[i - 1].is_uppercase() && c.get(i + 1).is_some_and(|n| n.is_lowercase())));
        if starts {
            out.push(' ');
        }
        out.push(ch);
    }
    out
}

/// The open worlds' clocks, worked out as the API does: Earth from the time of day, Orb Vallis from
/// its fixed 1,600-second cycle, Cetus (and the Cambion Drift, which follows it) from when the
/// Ostrons' bounties end, the last 50 minutes of each 150 being night.
fn cycles(ws: &Value, now_ms: i64) -> Map<String, Value> {
    let mut out = Map::new();
    let now = now_ms / 1000;
    let earth = now.rem_euclid(28_800);
    let (state, left) = if earth < 14_400 { ("day", 14_400 - earth) } else { ("night", 28_800 - earth) };
    out.insert("earthCycle".into(), json!({ "state": state, "expiry": iso((now + left) * 1000) }));
    // WFCD's current reference point for the Vallis cycle (a warm period starting then).
    let vallis = (now - 1_770_234_408).rem_euclid(1600);
    let (state, left) = if vallis < 400 { ("warm", 400 - vallis) } else { ("cold", 1600 - vallis) };
    out.insert("vallisCycle".into(), json!({ "state": state, "expiry": iso((now + left) * 1000) }));
    let cetus_end = current(ws, "CetusSyndicate", now_ms).and_then(|m| millis(&m["Expiry"]));
    if let Some(end) = cetus_end {
        let night_from = end - 50 * 60_000;
        let (cetus, cambion, until) = if now_ms < night_from { ("day", "fass", night_from) } else { ("night", "vome", end) };
        out.insert("cetusCycle".into(), json!({ "state": cetus, "expiry": iso(until) }));
        out.insert("cambionCycle".into(), json!({ "state": cambion, "expiry": iso(until) }));
    }
    out
}

/// What the game's own worldstate gives for the parts api.warframestat.us couldn't, by the API's names.
pub fn from_game(dir: &Path) -> Result<Map<String, Value>, String> {
    let t = tables(dir)?;
    let ws = get(WORLDSTATE[0]).or_else(|_| get(WORLDSTATE[1]))?;
    Ok(read(&ws, &t, (now() * 1000) as i64))
}

/// `from_game`, of the file `ws` and WFCD's tables `t`.
fn read(ws: &Value, t: &Value, now_ms: i64) -> Map<String, Value> {
    let mut p = parts(ws, &t["nodes"], &t["missions"], now_ms);
    p.extend(sorties(ws, &t["nodes"], &t["missions"], &t["sorties"]));
    let bounties = syndicates(ws, &t["jobs"], now_ms);
    if !bounties.is_empty() {
        p.insert("syndicateMissions".into(), Value::Array(bounties));
    }
    if let Some(c) = circuit(ws, now_ms) {
        p.insert("duviriCycle".into(), c);
    }
    // The file names rewards, items and challenges by path only. Without WFCD's names for them
    // these parts stay unread, rather than shown under a name made from the path.
    if t["names"].as_object().is_some_and(|n| !n.is_empty()) {
        let named = [
            ("invasions", invasions(ws, t)),
            ("dailyDeals", daily_deals(ws, t, now_ms)),
            ("nightwave", nightwave(ws, t, now_ms)),
            ("events", events(ws, t, now_ms)),
        ];
        p.extend(named.into_iter().filter_map(|(k, v)| Some((k.to_string(), v?))));
    }
    p
}

/// Begun, and not over yet.
fn running(x: &Value, now_ms: i64) -> bool {
    millis(&x["Expiry"]).is_some_and(|e| e > now_ms) && millis(&x["Activation"]).map_or(true, |a| a <= now_ms)
}

/// A list of the game's file, each entry as `read` gives it. None when the file has no such list, or
/// when it has entries and none of them reads (another layout): that is unread, not "none now".
fn list(raw: &Value, read: impl Fn(&Value) -> Option<Value>) -> Option<Vec<Value>> {
    let raw = raw.as_array()?;
    let out: Vec<Value> = raw.iter().filter_map(read).collect();
    (raw.is_empty() || !out.is_empty()).then_some(out)
}

/// The name WFCD's table has for a path (`names`).
fn known<'a>(t: &'a Value, path: &str) -> Option<&'a str> {
    t["names"][path.to_lowercase()].as_str()
}

/// A path's name; one the table lacks (new in the game) by the end of its path, in words, much as
/// the API does it (which splits a run of capitals into letters).
fn name_of(t: &Value, path: &str) -> String {
    known(t, path).map_or_else(|| words(path.rsplit('/').next().unwrap_or(path)), str::to_string)
}

fn node_name(t: &Value, node: &str) -> String {
    t["nodes"][node]["value"].as_str().unwrap_or(node).to_string()
}

/// WFCD's names for the factions that fight invasions; another keeps the game's own key, as in the API.
fn faction(key: &str) -> &str {
    match key {
        "FC_GRINEER" => "Grineer",
        "FC_CORPUS" => "Corpus",
        "FC_INFESTATION" => "Infested",
        _ => key,
    }
}

/// A reward in the API's shape (its `items` counted once each); None when it pays nothing.
fn reward(r: &Value, t: &Value) -> Option<Value> {
    let one = |path: &str, count: u64| json!({ "uniqueName": path, "type": name_of(t, path), "count": count });
    let items: Vec<&str> = r["items"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    let mut counted: Vec<Value> = items.iter().map(|p| one(p, 1)).collect();
    counted.extend(r["countedItems"].as_array().into_iter().flatten().filter_map(|c| Some(one(c["ItemType"].as_str()?, c["ItemCount"].as_u64().unwrap_or(1)))));
    let credits = r["credits"].as_u64().unwrap_or(0);
    let names: Vec<String> = items.iter().map(|p| name_of(t, p)).collect();
    (!counted.is_empty() || credits > 0).then(|| json!({ "items": names, "countedItems": counted, "credits": credits }))
}

/// The invasions in the API's shape. `Count` runs from -`Goal` (the defenders won) to `Goal` (the
/// attackers did), starting at 0; the API gives the attackers' share of that way, and against the
/// Infested what is left of theirs.
fn invasions(ws: &Value, t: &Value) -> Option<Value> {
    let out = list(&ws["Invasions"], |i| {
        let id = i["_id"]["$oid"].as_str()?;
        let node = i["Node"].as_str()?;
        // Each side's `MissionInfo` names who is fought when helping it: the other side.
        let side = |own: &str, foe: &str| i[foe]["faction"].as_str().or_else(|| i[own].as_str());
        let attacker = side("Faction", "DefenderMissionInfo");
        let defender = side("DefenderFaction", "AttackerMissionInfo");
        let infested = attacker == Some("FC_INFESTATION");
        let (count, goal) = (i["Count"].as_f64(), i["Goal"].as_f64().filter(|g| *g > 0.0));
        let completion = count.zip(goal).map(|(c, g)| (1.0 + c / g) * if infested { 100.0 } else { 50.0 });
        Some(json!({
            "id": id,
            "node": node_name(t, node),
            "desc": i["LocTag"].as_str().map(|d| name_of(t, d)),
            "activation": millis(&i["Activation"]).map(iso),
            "completed": i["Completed"].as_bool().unwrap_or(false),
            "completion": completion,
            "vsInfestation": infested,
            "attacker": { "faction": attacker.map(faction), "reward": reward(&i["AttackerReward"], t) },
            "defender": { "faction": defender.map(faction), "reward": reward(&i["DefenderReward"], t) },
        }))
    })?;
    Some(Value::Array(out))
}

/// Darvo's deal running now, in the API's shape.
fn daily_deals(ws: &Value, t: &Value, now_ms: i64) -> Option<Value> {
    let out = list(&ws["DailyDeals"], |d| {
        let path = d["StoreItem"].as_str().filter(|_| running(d, now_ms))?;
        Some(json!({
            "item": name_of(t, path),
            "uniqueName": path,
            "activation": millis(&d["Activation"]).map(iso),
            "expiry": iso(millis(&d["Expiry"])?),
            "originalPrice": d["OriginalPrice"].as_u64()?,
            "salePrice": d["SalePrice"].as_u64()?,
            "discount": d["Discount"].as_u64(),
            "total": d["AmountTotal"].as_u64(),
            "sold": d["AmountSold"].as_u64(),
        }))
    })?;
    Some(Value::Array(out))
}

/// Nightwave's challenges in the API's shape, with the standing it works out for each: 1,000 a day's,
/// 4,500 a week's, 7,000 an elite week's.
fn nightwave(ws: &Value, t: &Value, now_ms: i64) -> Option<Value> {
    let s = Some(&ws["SeasonInfo"]).filter(|s| running(s, now_ms))?;
    let challenges = list(&s["ActiveChallenges"], |c| {
        let path = c["Challenge"].as_str()?;
        let daily = c["Daily"].as_bool().unwrap_or(false);
        let elite = path.to_lowercase().contains("hard");
        Some(json!({
            "id": c["_id"]["$oid"].as_str().unwrap_or(path),
            "title": name_of(t, path),
            // What a challenge the table lacks asks for isn't known: nothing is said of it.
            "desc": t["tasks"][path.to_lowercase()].as_str().unwrap_or(""),
            "reputation": 1000 + if daily { 0 } else { 3500 } + if elite { 2500 } else { 0 },
            "isDaily": daily,
            "isElite": elite,
            "activation": millis(&c["Activation"]).map(iso),
            "expiry": iso(millis(&c["Expiry"])?),
        }))
    })?;
    Some(json!({ "activation": millis(&s["Activation"]).map(iso), "expiry": iso(millis(&s["Expiry"])?), "season": s["Season"], "phase": s["Phase"], "activeChallenges": challenges }))
}

/// The Circuit's picks this week, in the shape of the API's Duviri cycle. Without a `state`: the
/// file has the week, not Duviri's mood, so there is no clock to draw from it.
fn circuit(ws: &Value, now_ms: i64) -> Option<Value> {
    let week = ws["EndlessXpSchedule"].as_array()?.iter().find(|w| running(w, now_ms))?;
    let choices = list(&week["CategoryChoices"], |c| {
        let key = c["Category"].as_str()?;
        let category = match key {
            "EXC_NORMAL" => "normal",
            "EXC_HARD" => "hard",
            _ => return None,
        };
        Some(json!({ "category": category, "categoryKey": key, "choices": c["Choices"].as_array()? }))
    })
    .filter(|c| !c.is_empty())?;
    Some(json!({ "activation": iso(millis(&week["Activation"])?), "expiry": iso(millis(&week["Expiry"])?), "choices": choices }))
}

/// Events (the file's `Goals`; its `Events` are the news) not over yet, in the API's shape.
fn events(ws: &Value, t: &Value, now_ms: i64) -> Option<Value> {
    let mut out = list(&ws["Goals"], |g| {
        // Every reward the entry has, whatever it's for ("Reward", "BonusReward"…).
        let rewards: Vec<Value> = g.as_object()?.iter().filter(|(k, _)| k.to_lowercase().contains("reward")).filter_map(|(_, r)| reward(r, t)).filter(|r| r["countedItems"].as_array().is_some_and(|c| !c.is_empty())).collect();
        let steps: Vec<Value> = g["InterimRewards"].as_array().into_iter().flatten().enumerate().map(|(i, r)| json!({ "goal": g["InterimGoals"][i].as_i64(), "reward": reward(r, t) })).collect();
        Some(json!({
            "id": g["_id"]["$oid"].as_str()?,
            "description": name_of(t, g["Desc"].as_str()?),
            // Without words for it, nothing is said rather than its key.
            "tooltip": g["ToolTip"].as_str().and_then(|x| known(t, x)),
            "node": g["Node"].as_str().map(|n| node_name(t, n)),
            "activation": millis(&g["Activation"]).map(iso),
            "expiry": iso(millis(&g["Expiry"])?),
            "maximumScore": g["Goal"].as_i64(),
            "currentScore": g["Count"].as_i64(),
            "rewards": rewards,
            "interimSteps": steps,
        }))
    })?;
    let now = iso(now_ms);
    out.retain(|e| e["expiry"].as_str().is_some_and(|x| x > now.as_str()));
    Some(Value::Array(out))
}

/// A syndicate's bounties running now. The game's file also lists the next rotation ahead of time
/// (the same tag, starting when this one ends), which mustn't be taken for the current one.
fn current<'a>(ws: &'a Value, tag: &str, now_ms: i64) -> Option<&'a Value> {
    ws["SyndicateMissions"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|m| m["Tag"] == tag && running(m, now_ms))
        .min_by_key(|m| millis(&m["Expiry"]))
}

/// The game's tag for each place with bounties, and the syndicate the API names it by.
const SYNDICATES: [(&str, &str); 6] = [
    ("CetusSyndicate", "Ostrons"),
    ("SolarisSyndicate", "Solaris United"),
    ("EntratiSyndicate", "Entrati"),
    ("ZarimanSyndicate", "The Holdfasts"),
    ("EntratiLabSyndicate", "Cavia"),
    ("HexSyndicate", "The Hex"),
];

/// Logs the syndicates with bounties MyOrbiter has no place for, once per change.
fn log_new(tags: Vec<String>) {
    static LAST: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());
    let Ok(mut last) = LAST.lock() else { return };
    if *last == tags {
        return;
    }
    if !tags.is_empty() {
        log::info!(target: "myorbiter::app", "worldstate: bounties from a syndicate MyOrbiter doesn't know yet: {}", tags.join(", "));
    }
    *last = tags;
}

/// The open worlds' bounties in the API's shape, without the reward pools: those come from the drop
/// tables by level (as the API itself does), on the page. A syndicate the game adds comes after the
/// known ones under its own tag, as in the API, once it has bounties.
fn syndicates(ws: &Value, jobs: &Value, now_ms: i64) -> Vec<Value> {
    let mut places: Vec<(&str, &str)> = SYNDICATES.to_vec();
    for m in ws["SyndicateMissions"].as_array().into_iter().flatten() {
        let Some(tag) = m["Tag"].as_str().filter(|t| !places.iter().any(|(k, _)| k == t)) else { continue };
        if current(ws, tag, now_ms).is_some_and(|m| m["Jobs"].as_array().is_some_and(|j| !j.is_empty())) {
            places.push((tag, tag));
        }
    }
    log_new(places[SYNDICATES.len()..].iter().map(|(tag, _)| tag.to_string()).collect());
    let mut out = Vec::new();
    for (tag, name) in places {
        let Some(m) = current(ws, tag, now_ms) else { continue };
        let Some(expiry) = millis(&m["Expiry"]) else { continue };
        let list: Vec<Value> = m["Jobs"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|j| {
                let path = j["jobType"].as_str().unwrap_or("");
                // Isolation Vaults have no job, only the chamber: "ChamberB".
                let vault = j["locationTag"].as_str().and_then(|t| t.strip_prefix("Chamber")).map(|c| format!("Isolation Vault Chamber {c}"));
                let mut job = Map::new();
                job.insert("type".into(), json!(jobs[path.to_lowercase()].as_str().map(str::to_string).or(vault).unwrap_or_else(|| "Bounty".into())));
                if let (Some(lo), Some(hi)) = (j["minEnemyLevel"].as_u64(), j["maxEnemyLevel"].as_u64()) {
                    job.insert("enemyLevels".into(), json!([lo, hi]));
                }
                job.insert("standingStages".into(), j["xpAmounts"].clone());
                job.insert("minMR".into(), json!(j["masteryReq"].as_u64().unwrap_or(0)));
                job.insert("isVault".into(), json!(j["isVault"].as_bool().unwrap_or(false)));
                job.insert("uniqueName".into(), j["rewards"].clone());
                // Narmer's bounties run by day on the Plains and by night in the Vallis (as the API says).
                if path.contains("/Narmer/") {
                    let when = if m["Tag"] == "CetusSyndicate" { "day" } else { "night" };
                    job.insert("timeBound".into(), json!(when));
                }
                Value::Object(job)
            })
            .collect();
        out.push(json!({ "syndicate": name, "syndicateKey": name, "expiry": iso(expiry), "jobs": list }));
    }
    out
}

/// The Sortie and the Archon Hunt in the API's shape: the boss and each mission with its node.
fn sorties(ws: &Value, nodes: &Value, missions: &Value, data: &Value) -> Map<String, Value> {
    let mut out = Map::new();
    let mission = |m: &Value| m["missionType"].as_str().map(|t| missions[t]["value"].as_str().unwrap_or(t).to_string()).unwrap_or_default();
    let node = |m: &Value| m["node"].as_str().map(|n| nodes[n]["value"].as_str().unwrap_or(n).to_string()).unwrap_or_default();
    let boss = |s: &Value| {
        let key = s["Boss"].as_str().unwrap_or("");
        (data["bosses"][key]["name"].as_str().unwrap_or(key).to_string(), data["bosses"][key]["faction"].as_str().unwrap_or("").to_string())
    };
    if let Some(s) = ws["Sorties"].as_array().and_then(|a| a.first()) {
        if let Some(expiry) = millis(&s["Expiry"]) {
            let (name, faction) = boss(s);
            let variants: Vec<Value> = s["Variants"].as_array().into_iter().flatten().map(|v| {
                let m = v["modifierType"].as_str().unwrap_or("");
                json!({ "missionType": mission(v), "node": node(v), "modifier": data["modifierTypes"][m].as_str().unwrap_or(m) })
            }).collect();
            out.insert("sortie".into(), json!({ "expiry": iso(expiry), "boss": name, "faction": faction, "variants": variants }));
        }
    }
    if let Some(s) = ws["LiteSorties"].as_array().and_then(|a| a.first()) {
        if let Some(expiry) = millis(&s["Expiry"]) {
            let (name, faction) = boss(s);
            let list: Vec<Value> = s["Missions"].as_array().into_iter().flatten().map(|m| json!({ "type": mission(m), "node": node(m) })).collect();
            out.insert("archonHunt".into(), json!({ "expiry": iso(expiry), "boss": name, "faction": faction, "missions": list }));
        }
    }
    out
}

fn parts(ws: &Value, nodes: &Value, missions: &Value, now_ms: i64) -> Map<String, Value> {
    let mut out = cycles(ws, now_ms);
    out.insert("fissures".into(), Value::Array(parse(ws, nodes, missions)));
    if let Some(b) = ws["VoidTraders"].as_array().and_then(|a| a.first()).and_then(|t| trader(t, nodes)) {
        out.insert("voidTrader".into(), b);
    }
    if let Some(v) = ws["PrimeVaultTraders"].as_array().and_then(|a| a.first()).and_then(|t| trader(t, nodes)) {
        out.insert("vaultTrader".into(), v);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A folder of its own for one test, empty.
    fn scratch(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("myorbiter-tables-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// Stands in for the four downloads; `failing` names the ones that fail. Counts what was asked.
    fn downloads<'a>(failing: &'static [&'static str], asked: &'a std::cell::RefCell<Vec<String>>) -> impl Fn(&str) -> Result<Value, String> + 'a {
        move |url: &str| {
            asked.borrow_mut().push(url.to_string());
            if failing.contains(&url) {
                return Err(format!("{url}: timed out"));
            }
            Ok(match url {
                NODES => json!({ "SolNode1": { "value": "Fresh Node (Mercury)" } }),
                MISSIONS => json!({ "MT_DEFENSE": { "value": "Defense" } }),
                SORTIES => json!({ "bosses": { "SORTIE_BOSS_FRESH": { "name": "Fresh Boss" } } }),
                LANGUAGES => json!({ "/lotus/types/gameplay/eidolon/jobs/freshjob": { "value": "Fresh Job" } }),
                _ => panic!("not one of the four tables: {url}"),
            })
        }
    }

    #[test]
    fn tables_stamped_ahead_of_the_clock_are_not_fresh() {
        let dir = scratch("ahead");
        // Saved while the clock ran an hour ahead, then set right: read again now, not in a week and an hour.
        let ahead = json!({ "at": now() + 3600, "nodes": { "SolNode1": { "value": "Old Node" } }, "missions": {}, "sorties": { "bosses": {} }, "jobs": {}, "names": {} });
        fs::write(dir.join(TABLES), serde_json::to_vec(&ahead).unwrap()).unwrap();
        let asked = std::cell::RefCell::new(Vec::new());
        let t = tables_with(&dir, downloads(&[], &asked)).unwrap();
        assert_eq!(t["nodes"]["SolNode1"]["value"], "Fresh Node (Mercury)");
        assert!(t["at"].as_u64().unwrap() <= now());
        // A copy saved now holds: nothing is asked again.
        asked.borrow_mut().clear();
        assert_eq!(tables_with(&dir, downloads(&[], &asked)).unwrap(), t);
        assert!(asked.borrow().is_empty(), "{:?}", asked.borrow());
        let _ = fs::remove_dir_all(dir);
    }

    /// A download (the game's worldstate, WFCD's tables) larger than `MAX_BODY` ends in an error, and
    /// the copy on disk is used. Against a server on this machine.
    #[test]
    fn an_answer_over_the_limit_is_an_error() {
        let addr = crate::test_http::serve_padded(crate::MAX_BODY as usize + 2);
        assert!(get(&addr).is_err());
        let (addr, served) = crate::test_http::serve_once(r#"{"SolNode1": {}}"#);
        assert!(get(&addr).unwrap()["SolNode1"].is_object());
        served.join().unwrap();
    }

    #[test]
    fn a_download_that_fails_keeps_that_part_of_the_copy_on_disk() {
        let dir = scratch("partial");
        // A whole copy, a week and a day old: due to be read again.
        let old = json!({ "at": now() - 8 * 24 * 3600, "nodes": { "SolNode1": { "value": "Old Node" } }, "missions": {},
                          "sorties": { "bosses": { "SORTIE_BOSS_OLD": { "name": "Old Boss" } } }, "jobs": { "/old/jobs/oldjob": "Old Job" }, "names": { "/old/item": "Old Item" } });
        fs::write(dir.join(TABLES), serde_json::to_vec(&old).unwrap()).unwrap();
        let asked = std::cell::RefCell::new(Vec::new());
        // The sortie table fails: its part is carried over, the rest is new.
        let t = tables_with(&dir, downloads(&[SORTIES], &asked)).unwrap();
        assert_eq!(t["nodes"]["SolNode1"]["value"], "Fresh Node (Mercury)");
        assert_eq!(t["sorties"], old["sorties"], "carried over");
        assert_eq!(t["jobs"]["/lotus/types/gameplay/eidolon/jobs/freshjob"], "Fresh Job");
        let saved: Value = serde_json::from_slice(&fs::read(dir.join(TABLES)).unwrap()).unwrap();
        assert_eq!(saved, t, "the whole copy is what's kept");
        // It holds: the next call asks for nothing.
        asked.borrow_mut().clear();
        tables_with(&dir, downloads(&[], &asked)).unwrap();
        assert!(asked.borrow().is_empty(), "{:?}", asked.borrow());
        // The language table failing: the bounties' names are carried over the same way.
        fs::write(dir.join(TABLES), serde_json::to_vec(&old).unwrap()).unwrap();
        let t = tables_with(&dir, downloads(&[LANGUAGES], &asked)).unwrap();
        assert_eq!(t["jobs"], old["jobs"]);
        assert_eq!(t["sorties"]["bosses"]["SORTIE_BOSS_FRESH"]["name"], "Fresh Boss");
        // With no copy on disk to carry from, the rest still works, and the next call tries again.
        fs::remove_file(dir.join(TABLES)).unwrap();
        let t = tables_with(&dir, downloads(&[SORTIES], &asked)).unwrap();
        assert_eq!((t["nodes"]["SolNode1"]["value"].as_str(), t["sorties"].clone()), (Some("Fresh Node (Mercury)"), json!({})));
        asked.borrow_mut().clear();
        tables_with(&dir, downloads(&[], &asked)).unwrap();
        assert_eq!(asked.borrow().len(), 4);
        // The node table failing: the copy on disk, whole, as before.
        fs::write(dir.join(TABLES), serde_json::to_vec(&old).unwrap()).unwrap();
        assert_eq!(tables_with(&dir, downloads(&[NODES], &asked)).unwrap(), old);
        let _ = fs::remove_dir_all(dir);
    }

    /// `downloads`, with `url` answering `answer` instead.
    fn answering<'a>(url: &'static str, answer: Value, asked: &'a std::cell::RefCell<Vec<String>>) -> impl Fn(&str) -> Result<Value, String> + 'a {
        let inner = downloads(&[], asked);
        move |u: &str| if u == url { asked.borrow_mut().push(u.to_string()); Ok(answer.clone()) } else { inner(u) }
    }

    /// A whole copy a week and a day old: due to be read again.
    fn old_copy() -> Value {
        json!({ "at": now() - 8 * 24 * 3600, "nodes": { "SolNode1": { "value": "Old Node" } }, "missions": { "MT_DEFENSE": { "value": "Defense" } },
                "sorties": { "bosses": { "SORTIE_BOSS_OLD": { "name": "Old Boss" } } }, "jobs": { "/old/jobs/oldjob": "Old Job" }, "names": { "/old/item": "Old Item" } })
    }

    /// The node or mission-type table answers with nothing usable (empty, a list, an error object):
    /// the copy on disk stays as it was, and is what's used, checked now so it holds its week.
    #[test]
    fn an_empty_or_garbled_table_never_replaces_the_copy_on_disk() {
        let dir = scratch("garbled");
        let asked = std::cell::RefCell::new(Vec::new());
        let old = old_copy();
        for url in [NODES, MISSIONS] {
            for answer in [json!({}), json!([]), json!({ "message": "Not Found" }), json!("404: Not Found")] {
                fs::write(dir.join(TABLES), serde_json::to_vec(&old).unwrap()).unwrap();
                let t = tables_with(&dir, answering(url, answer.clone(), &asked)).unwrap();
                assert_eq!(unstamped(&t), unstamped(&old), "{url} answered {answer}: the copy on disk");
                let saved: Value = serde_json::from_slice(&fs::read(dir.join(TABLES)).unwrap()).unwrap();
                assert_eq!(unstamped(&saved), unstamped(&old), "{url} answered {answer}: kept as it was");
                // Checked now: it holds its week, and the next call asks for nothing.
                asked.borrow_mut().clear();
                assert_eq!(unstamped(&tables_with(&dir, downloads(&[], &asked)).unwrap()), unstamped(&old));
                assert!(asked.borrow().is_empty(), "{url} answered {answer}: {:?}", asked.borrow());
            }
        }
        let _ = fs::remove_dir_all(dir);
    }

    /// A copy without the time it was read at.
    fn unstamped(c: &Value) -> Value {
        let mut c = c.clone();
        c.as_object_mut().map(|o| o.remove("at"));
        c
    }

    /// A part (the sortie table, the bounties' names) that answers empty is carried over from the
    /// copy on disk, as one whose download fails is. Good answers are kept, as before.
    #[test]
    fn an_empty_part_never_replaces_that_part_of_the_copy_on_disk() {
        let dir = scratch("garbled-part");
        let asked = std::cell::RefCell::new(Vec::new());
        let old = old_copy();
        for (url, part) in [(SORTIES, "sorties"), (LANGUAGES, "jobs")] {
            fs::write(dir.join(TABLES), serde_json::to_vec(&old).unwrap()).unwrap();
            let t = tables_with(&dir, answering(url, json!({}), &asked)).unwrap();
            assert_eq!(t[part], old[part], "{url} answered empty: that part carried over");
            assert_eq!(t["nodes"]["SolNode1"]["value"], "Fresh Node (Mercury)", "the rest is new");
        }
        // Good answers are kept, as before.
        fs::write(dir.join(TABLES), serde_json::to_vec(&old).unwrap()).unwrap();
        let t = tables_with(&dir, downloads(&[], &asked)).unwrap();
        assert_eq!(t["nodes"]["SolNode1"]["value"], "Fresh Node (Mercury)");
        let saved: Value = serde_json::from_slice(&fs::read(dir.join(TABLES)).unwrap()).unwrap();
        assert_eq!(saved, t);
        let _ = fs::remove_dir_all(dir);
    }

    /// With no copy on disk, an empty node table is handled as it always was: it's what there is,
    /// so it's used and written.
    #[test]
    fn an_empty_table_with_no_copy_is_used_as_before() {
        let dir = scratch("garbled-first");
        let asked = std::cell::RefCell::new(Vec::new());
        let t = tables_with(&dir, answering(NODES, json!({}), &asked)).unwrap();
        assert_eq!(t["nodes"], json!({}));
        let saved: Value = serde_json::from_slice(&fs::read(dir.join(TABLES)).unwrap()).unwrap();
        assert_eq!(saved, t, "written, as before");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn sortie_and_archon_hunt_from_the_game() {
        let ws = json!({
            "Sorties": [{ "Expiry": { "$date": { "$numberLong": "1793497200000" } }, "Boss": "SORTIE_BOSS_KELA", "Variants": [{ "missionType": "MT_DEFENSE", "modifierType": "SORTIE_MODIFIER_IMPACT", "node": "SolNode125" }] }],
            "LiteSorties": [{ "Expiry": { "$date": { "$numberLong": "1793497200000" } }, "Boss": "SORTIE_BOSS_AMAR", "Missions": [{ "missionType": "MT_DEFENSE", "node": "SolNode125" }] }]
        });
        let nodes = json!({ "SolNode125": { "value": "Stephano (Uranus)" } });
        let missions = json!({ "MT_DEFENSE": { "value": "Defense" } });
        let data = json!({ "bosses": { "SORTIE_BOSS_KELA": { "name": "Kela De Thaym", "faction": "Grineer" } }, "modifierTypes": { "SORTIE_MODIFIER_IMPACT": "Enemy Physical Enhancement: Impact" } });
        let s = sorties(&ws, &nodes, &missions, &data);
        assert_eq!(s["sortie"]["boss"], "Kela De Thaym");
        assert_eq!(s["sortie"]["variants"][0]["node"], "Stephano (Uranus)");
        assert_eq!(s["sortie"]["variants"][0]["modifier"], "Enemy Physical Enhancement: Impact");
        assert_eq!(s["archonHunt"]["boss"], "SORTIE_BOSS_AMAR", "a boss the table doesn't know keeps its key");
        assert_eq!(s["archonHunt"]["missions"][0]["type"], "Defense");
    }

    /// Reads the game's live worldstate (network): `cargo test live_from_the_game -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn live_from_the_game() {
        let dir = std::env::temp_dir().join(format!("myorbiter-ws-test-{}", now()));
        let p = from_game(&dir).expect("read");
        println!("{}", serde_json::to_string_pretty(&p).unwrap());
        assert!(!p["fissures"].as_array().unwrap().is_empty(), "fissures");
        assert!(p["syndicateMissions"].as_array().is_some_and(|s| s.len() >= 3), "bounties");
    }

    #[test]
    fn store_names_in_words() {
        assert_eq!(words("EvilBaroArmourA"), "Evil Baro Armour A");
        assert_eq!(words("MPVNidusPrimeSinglePack"), "MPV Nidus Prime Single Pack");
        assert_eq!(words("PrimeScarfDItem"), "Prime Scarf D Item");
        assert_eq!(words("Plain"), "Plain");
    }

    #[test]
    fn bounties_from_the_game() {
        let ws = json!({ "SyndicateMissions": [
            { "Tag": "CetusSyndicate", "Activation": { "$date": { "$numberLong": "1793495445687" } }, "Expiry": { "$date": { "$numberLong": "1793504445687" } }, "Jobs": [
                { "jobType": "/Lotus/Types/Gameplay/Eidolon/Jobs/AttritionBountyCap", "rewards": "/Lotus/Types/Game/MissionDecks/EidolonJobMissionRewards/TierATableCRewards", "masteryReq": 0, "minEnemyLevel": 5, "maxEnemyLevel": 15, "xpAmounts": [470, 470, 470] },
                { "jobType": "/Lotus/Types/Gameplay/Eidolon/Jobs/SomethingNew", "masteryReq": 3, "minEnemyLevel": 30, "maxEnemyLevel": 50, "xpAmounts": [600] },
                { "jobType": "/Lotus/Types/Gameplay/Eidolon/Jobs/Narmer/AttritionBountyExt", "masteryReq": 0, "minEnemyLevel": 50, "maxEnemyLevel": 70, "xpAmounts": [780] },
                { "rewards": "/Lotus/Types/Game/MissionDecks/DeimosMissionRewards/VaultBountyTierATableBRewards", "masteryReq": 5, "minEnemyLevel": 30, "maxEnemyLevel": 40, "xpAmounts": [2, 2, 2, 4], "locationTag": "ChamberB", "isVault": true }
            ] },
            { "Tag": "SteelMeridianSyndicate", "Expiry": { "$date": { "$numberLong": "1793504445687" } }, "Jobs": [] },
            { "Tag": "CetusSyndicate", "Activation": { "$date": { "$numberLong": "1793504445687" } }, "Expiry": { "$date": { "$numberLong": "1793513445687" } }, "Jobs": [
                { "jobType": "/Lotus/Types/Gameplay/Eidolon/Jobs/Next", "minEnemyLevel": 5, "maxEnemyLevel": 15 }
            ] }
        ] });
        let names = job_names(&json!({ "/lotus/types/gameplay/eidolon/jobs/attritionbountycap": { "value": "Capture Their Leader" }, "/lotus/language/other": { "value": "x" } }));
        assert_eq!(names.as_object().unwrap().len(), 1, "only the bounties' names are kept");
        let s = syndicates(&ws, &names, 1_793_500_000_000);
        assert_eq!(s.len(), 1, "only the places with bounties, and only the rotation running now");
        let next = syndicates(&ws, &names, 1_793_505_000_000);
        assert_eq!(next[0]["expiry"], "2026-11-01T06:10:45.687Z", "once it starts, the next rotation");
        assert_eq!(s[0]["syndicate"], "Ostrons");
        assert_eq!(s[0]["expiry"], "2026-11-01T03:40:45.687Z");
        let j = &s[0]["jobs"];
        assert_eq!(j[0]["type"], "Capture Their Leader");
        assert_eq!(j[0]["enemyLevels"], json!([5, 15]));
        assert_eq!(j[0]["standingStages"], json!([470, 470, 470]));
        assert_eq!(j[1]["type"], "Bounty", "a job the table doesn't name yet");
        assert_eq!(j[1]["minMR"], 3);
        assert_eq!(j[2]["timeBound"], "day", "Narmer on the Plains");
        assert!(j[0]["timeBound"].is_null());
        assert_eq!(j[3]["type"], "Isolation Vault Chamber B");
        assert_eq!(j[3]["isVault"], true);
    }

    #[test]
    fn baro_varzia_and_the_clocks_from_the_game() {
        let at = 1_793_491_200_000_i64; // 2026-11-01 00:00 UTC
        let ws = json!({
            "VoidTraders": [{ "Activation": { "$date": { "$numberLong": "1793400000000" } }, "Expiry": { "$date": { "$numberLong": "1793600000000" } }, "Node": "MercuryHUB", "Manifest": [{ "ItemType": "/Lotus/StoreItems/Upgrades/Mods/Rifle/Expert/WeaponFireDamageModExpert", "PrimePrice": 350, "RegularPrice": 110000 }] }],
            "PrimeVaultTraders": [{ "Activation": { "$date": { "$numberLong": "1793400000000" } }, "Expiry": { "$date": { "$numberLong": "1795000000000" } }, "Node": "TennoConHUB2", "Manifest": [{ "ItemType": "/Lotus/StoreItems/Types/Game/Projections/T1VoidProjectionA", "RegularPrice": 1 }] }],
            "SyndicateMissions": [{ "Tag": "CetusSyndicate", "Expiry": { "$date": { "$numberLong": "1793494800000" } } }]
        });
        let nodes = json!({ "MercuryHUB": { "value": "Larunda Relay (Mercury)" } });
        let p = parts(&ws, &nodes, &json!({}), at);
        assert_eq!(p["voidTrader"]["location"], "Larunda Relay (Mercury)");
        assert_eq!(p["voidTrader"]["inventory"][0]["ducats"], 350);
        assert_eq!(p["vaultTrader"]["inventory"][0]["credits"], 1);
        assert_eq!(p["earthCycle"]["state"], "day", "midnight UTC is the start of an Earth day");
        assert_eq!(p["earthCycle"]["expiry"], "2026-11-01T04:00:00.000Z");
        // Bounties end at 01:00, so night runs from 00:10: at 00:00 it's still day.
        assert_eq!((p["cetusCycle"]["state"].as_str(), p["cetusCycle"]["expiry"].as_str()), (Some("day"), Some("2026-11-01T00:10:00.000Z")));
        assert_eq!(p["cambionCycle"]["state"], "fass");
        assert!(p["fissures"].as_array().unwrap().is_empty());
    }

    #[test]
    fn reads_fissures_and_storms_in_the_apis_shape() {
        let ws = json!({
            "ActiveMissions": [
                { "_id": { "$oid": "abc" }, "Region": 9, "Activation": { "$date": { "$numberLong": "1793490000000" } }, "Expiry": { "$date": { "$numberLong": "1793497200000" } }, "Node": "SolNode125", "MissionType": "MT_DEFENSE", "Modifier": "VoidT2", "Hard": true },
                { "_id": { "$oid": "x" }, "Expiry": { "$date": { "$numberLong": "1793497200000" } }, "Node": "SolNode1", "MissionType": "MT_CAPTURE", "Modifier": "VoidT9" },
                { "_id": { "$oid": "none" }, "Expiry": { "$date": { "$numberLong": "1793497200000" } }, "Node": "SolNode1", "MissionType": "MT_CAPTURE" }
            ],
            "VoidStorms": [ { "_id": { "$oid": "s1" }, "Node": "CrewBattleNode519", "Expiry": { "$date": { "$numberLong": "1793497200000" } }, "ActiveMissionTier": "VoidT1" } ]
        });
        let nodes = json!({
            "SolNode125": { "value": "Stephano (Uranus)", "enemy": "Grineer", "type": "Defense" },
            "CrewBattleNode519": { "value": "Kasio's Rest (Neptune Proxima)", "enemy": "Corpus", "type": "Skirmish" }
        });
        let missions = json!({ "MT_DEFENSE": { "value": "Defense" } });
        let fs = parse(&ws, &nodes, &missions);
        assert_eq!(fs.len(), 3, "an unknown tier is kept by its key; a fissure with no tier is left out");
        assert_eq!(fs[0]["node"], "Stephano (Uranus)");
        assert_eq!((fs[0]["tier"].as_str(), fs[0]["tierNum"].as_u64(), fs[0]["isHard"].as_bool()), (Some("Meso"), Some(2), Some(true)));
        assert_eq!(fs[0]["expiry"], "2026-11-01T01:40:00.000Z");
        assert_eq!((fs[1]["id"].as_str(), fs[1]["tier"].as_str(), fs[1]["tierNum"].as_u64()), (Some("x"), Some("VoidT9"), Some(0)));
        assert_eq!((fs[2]["missionType"].as_str(), fs[2]["isStorm"].as_bool(), fs[2]["tier"].as_str()), (Some("Skirmish"), Some(true), Some("Lith")));
    }

    /// A time as the game's file writes it.
    fn at(ms: i64) -> Value {
        json!({ "$date": { "$numberLong": ms.to_string() } })
    }

    const HOUR: i64 = 3_600_000;
    /// 2026-11-04 12:00 UTC, a Wednesday; its week began on Monday the 2nd.
    const NOON: i64 = 1_793_793_600_000;
    const MONDAY: i64 = 1_793_577_600_000;

    /// WFCD's tables as `tables_with` keeps them, from a made-up language table.
    fn made_up_tables() -> Value {
        let dir = scratch("made-up");
        let asked = std::cell::RefCell::new(Vec::new());
        let languages = json!({
            "/lotus/language/menu/examplesiege": { "value": "Example Siege" },
            "/lotus/types/recipes/weapons/weaponparts/examplestock": { "value": "Example Stock" },
            "/lotus/types/items/research/examplecomponent": { "value": "Fieldthing" },
            "/lotus/storeitems/weapons/tenno/pistol/examplepistol": { "value": "Example Vandal" },
            "/lotus/types/challenges/seasons/daily/seasondailyexample": { "value": "Swift Example", "desc": "Do 5 examples" },
            // Some of WFCD's keys keep their capitals.
            "/Lotus/Types/Challenges/Seasons/WeeklyHard/SeasonWeeklyHardExample": { "value": "Example Expert", "desc": "Do 500 examples" },
            "/lotus/language/g1quests/exampleeventname": { "value": "Operation: Example" },
            "/lotus/language/g1quests/exampleeventdesc": { "value": "Hold the example" }
        });
        let t = tables_with(&dir, answering(LANGUAGES, languages, &asked)).unwrap();
        let _ = fs::remove_dir_all(dir);
        t
    }

    #[test]
    fn invasions_from_the_game() {
        let ws = json!({ "Invasions": [
            { "_id": { "$oid": "inv1" }, "Faction": "FC_CORPUS", "DefenderFaction": "FC_GRINEER", "Node": "SolNode1", "Count": -250, "Goal": 1000, "Completed": false,
              "LocTag": "/Lotus/Language/Menu/ExampleSiege", "Activation": at(NOON - HOUR),
              "AttackerReward": { "countedItems": [{ "ItemType": "/Lotus/Types/Recipes/Weapons/WeaponParts/ExampleStock", "ItemCount": 1 }] }, "AttackerMissionInfo": { "faction": "FC_GRINEER" },
              "DefenderReward": { "countedItems": [{ "ItemType": "/Lotus/Types/Items/Research/ExampleComponent", "ItemCount": 3 }] }, "DefenderMissionInfo": { "faction": "FC_CORPUS" } },
            { "_id": { "$oid": "inv2" }, "Faction": "FC_INFESTATION", "DefenderFaction": "FC_CORPUS", "Node": "SolNodeNew", "Count": -400, "Goal": 1000, "Completed": false,
              "AttackerReward": [], "AttackerMissionInfo": { "faction": "FC_CORPUS" },
              "DefenderReward": { "countedItems": [{ "ItemType": "/Lotus/Types/Recipes/Weapons/BrandNewBlueprint", "ItemCount": 1 }] }, "DefenderMissionInfo": { "faction": "FC_INFESTATION" } },
            { "_id": { "$oid": "inv3" }, "Faction": "FC_GRINEER", "DefenderFaction": "FC_CORPUS", "Node": "SolNode1", "Count": 1001, "Goal": 1000, "Completed": true }
        ] });
        let p = read(&ws, &made_up_tables(), NOON);
        let inv = &p.get("invasions").expect("read")[0];
        assert_eq!((inv["id"].as_str(), inv["node"].as_str(), inv["desc"].as_str()), (Some("inv1"), Some("Fresh Node (Mercury)"), Some("Example Siege")));
        // The side attacking is the one its own missions are flown for: the defenders are fought there.
        assert_eq!((inv["attacker"]["faction"].as_str(), inv["defender"]["faction"].as_str()), (Some("Corpus"), Some("Grineer")));
        let paid = &inv["attacker"]["reward"]["countedItems"][0];
        // The path as the API writes it: it is part of what a notice is sent once for.
        assert_eq!(*paid, json!({ "uniqueName": "/Lotus/Types/Recipes/Weapons/WeaponParts/ExampleStock", "type": "Example Stock", "count": 1 }));
        assert_eq!((inv["defender"]["reward"]["countedItems"][0]["type"].as_str(), inv["defender"]["reward"]["countedItems"][0]["count"].as_u64()), (Some("Fieldthing"), Some(3)));
        assert_eq!((inv["completion"].as_f64(), inv["completed"].as_bool(), inv["vsInfestation"].as_bool()), (Some(37.5), Some(false), Some(false)));
        // Against the Infested the defenders start with all of it, and the attackers pay nothing.
        let inf = &p["invasions"][1];
        assert_eq!((inf["completion"].as_f64(), inf["vsInfestation"].as_bool(), inf["attacker"]["faction"].as_str()), (Some(60.0), Some(true), Some("Infested")));
        assert!(inf["attacker"]["reward"].is_null());
        assert_eq!((inf["node"].as_str(), inf["defender"]["reward"]["countedItems"][0]["type"].as_str()), (Some("SolNodeNew"), Some("Brand New Blueprint")), "what the tables lack keeps its own name");
        assert_eq!(p["invasions"][2]["completed"], true);
    }

    #[test]
    fn darvos_deal_from_the_game() {
        let deal = |from: i64, to: i64, price: u64| json!({ "StoreItem": "/Lotus/StoreItems/Weapons/Tenno/Pistol/ExamplePistol", "Activation": at(from), "Expiry": at(to), "Discount": 30, "OriginalPrice": 190, "SalePrice": price, "AmountTotal": 150, "AmountSold": 22 });
        // Yesterday's and tomorrow's beside it: only the one running is Darvo's deal.
        let ws = json!({ "DailyDeals": [deal(NOON - 50 * HOUR, NOON - 24 * HOUR, 1), deal(NOON + 2 * HOUR, NOON + 28 * HOUR, 2), deal(NOON - 24 * HOUR, NOON + 2 * HOUR, 133)] });
        let p = read(&ws, &made_up_tables(), NOON);
        assert_eq!(p.get("dailyDeals"), Some(&json!([{
            "item": "Example Vandal", "uniqueName": "/Lotus/StoreItems/Weapons/Tenno/Pistol/ExamplePistol", "activation": "2026-11-03T12:00:00.000Z", "expiry": "2026-11-04T14:00:00.000Z",
            "originalPrice": 190, "salePrice": 133, "discount": 30, "total": 150, "sold": 22
        }])));
    }

    #[test]
    fn nightwave_from_the_game() {
        let act = |id: &str, path: &str, daily: bool| {
            let mut c = json!({ "_id": { "$oid": id }, "Activation": at(MONDAY), "Expiry": at(MONDAY + 168 * HOUR), "Challenge": path });
            if daily { c["Daily"] = json!(true); }
            c
        };
        let mut ws = json!({ "SeasonInfo": { "Activation": at(MONDAY - 999 * HOUR), "Expiry": at(MONDAY + 999 * HOUR), "AffiliationTag": "ExampleSyndicate", "Season": 99, "Phase": 0, "Params": "", "ActiveChallenges": [
            act("c1", "/Lotus/Types/Challenges/Seasons/Daily/SeasonDailyExample", true),
            act("c2", "/Lotus/Types/Challenges/Seasons/Weekly/SeasonWeeklyBrandNew", false),
            act("c3", "/Lotus/Types/Challenges/Seasons/WeeklyHard/SeasonWeeklyHardExample", false)
        ] } });
        let p = read(&ws, &made_up_tables(), NOON);
        let nw = p.get("nightwave").expect("read");
        assert_eq!(nw["expiry"], iso(MONDAY + 999 * HOUR));
        let c = &nw["activeChallenges"];
        assert_eq!(c[0], json!({ "id": "c1", "title": "Swift Example", "desc": "Do 5 examples", "reputation": 1000, "isDaily": true, "isElite": false, "activation": "2026-11-02T00:00:00.000Z", "expiry": "2026-11-09T00:00:00.000Z" }));
        assert_eq!((c[1]["title"].as_str(), c[1]["desc"].as_str(), c[1]["reputation"].as_u64()), (Some("Season Weekly Brand New"), Some(""), Some(4500)), "not in the table yet: its own name, and no made-up task");
        assert_eq!((c[2]["title"].as_str(), c[2]["desc"].as_str(), c[2]["reputation"].as_u64(), c[2]["isElite"].as_bool()), (Some("Example Expert"), Some("Do 500 examples"), Some(7000), Some(true)));
        // Between two seasons there is none.
        ws["SeasonInfo"]["Expiry"] = at(NOON - HOUR);
        assert!(!read(&ws, &made_up_tables(), NOON).contains_key("nightwave"));
    }

    #[test]
    fn the_circuits_week_from_the_game() {
        let week = |from: i64, frame: &str| json!({ "Activation": at(from), "Expiry": at(from + 168 * HOUR), "CategoryChoices": [{ "Category": "EXC_NORMAL", "Choices": [frame, "Mag"] }, { "Category": "EXC_HARD", "Choices": ["Braton"] }] });
        let ws = json!({ "EndlessXpSchedule": [week(MONDAY - 168 * HOUR, "Last"), week(MONDAY, "This"), week(MONDAY + 168 * HOUR, "Next")] });
        let p = read(&ws, &made_up_tables(), NOON);
        let c = p.get("duviriCycle").expect("read");
        assert_eq!(c["choices"], json!([{ "category": "normal", "categoryKey": "EXC_NORMAL", "choices": ["This", "Mag"] }, { "category": "hard", "categoryKey": "EXC_HARD", "choices": ["Braton"] }]));
        assert_eq!((c["activation"].as_str(), c["expiry"].as_str()), (Some("2026-11-02T00:00:00.000Z"), Some("2026-11-09T00:00:00.000Z")));
        assert!(c.get("state").is_none(), "the file says nothing of Duviri's mood");
        assert!(!read(&ws, &made_up_tables(), MONDAY + 999 * HOUR).contains_key("duviriCycle"), "an old week is no reading");
    }

    #[test]
    fn events_from_the_game() {
        let ws = json!({ "Events": [{ "Messages": [] }], "Goals": [
            { "_id": { "$oid": "ev1" }, "Activation": at(NOON - HOUR), "Expiry": at(NOON + HOUR), "Count": 40, "Goal": 100, "Node": "SolNode1",
              "Desc": "/Lotus/Language/G1Quests/ExampleEventName", "ToolTip": "/Lotus/Language/G1Quests/ExampleEventDesc",
              "Reward": { "credits": 5000, "items": ["/Lotus/StoreItems/Weapons/Tenno/Pistol/ExamplePistol"] },
              "InterimGoals": [10], "InterimRewards": [{ "countedItems": [{ "ItemType": "/Lotus/Types/Items/Research/ExampleComponent", "ItemCount": 2 }] }] },
            { "_id": { "$oid": "ev2" }, "Activation": at(NOON - HOUR), "Expiry": at(NOON + HOUR), "Desc": "/Lotus/Language/G1Quests/RoadToNowhereEventName", "ToolTip": "/Lotus/Language/G1Quests/RoadToNowhereTip" },
            { "_id": { "$oid": "ev3" }, "Expiry": at(NOON - HOUR), "Desc": "/Lotus/Language/G1Quests/ExampleEventName" }
        ] });
        let p = read(&ws, &made_up_tables(), NOON);
        let ev = p.get("events").expect("read").as_array().unwrap();
        assert_eq!(ev.len(), 2, "one that is over is left out");
        assert_eq!((ev[0]["id"].as_str(), ev[0]["description"].as_str(), ev[0]["tooltip"].as_str(), ev[0]["node"].as_str()), (Some("ev1"), Some("Operation: Example"), Some("Hold the example"), Some("Fresh Node (Mercury)")));
        assert_eq!((ev[0]["currentScore"].as_i64(), ev[0]["maximumScore"].as_i64(), ev[0]["expiry"].as_str()), (Some(40), Some(100), Some("2026-11-04T13:00:00.000Z")));
        assert_eq!((ev[0]["rewards"][0]["countedItems"][0]["type"].as_str(), ev[0]["rewards"][0]["credits"].as_u64()), (Some("Example Vandal"), Some(5000)));
        assert_eq!((ev[0]["interimSteps"][0]["goal"].as_i64(), ev[0]["interimSteps"][0]["reward"]["countedItems"][0]["type"].as_str()), (Some(10), Some("Fieldthing")));
        assert_eq!((ev[1]["description"].as_str(), ev[1]["tooltip"].is_null(), ev[1]["maximumScore"].is_null()), (Some("Road To Nowhere Event Name"), true, true), "no words for it: nothing made up");
    }

    /// Each part only when the file has it, and only when it reads: an empty list is "none now", a
    /// missing or garbled one is unread.
    #[test]
    fn a_part_the_game_file_lacks_is_left_out() {
        const PARTS: [&str; 5] = ["invasions", "dailyDeals", "nightwave", "duviriCycle", "events"];
        let has = |ws: Value, t: &Value| PARTS.into_iter().filter(|k| read(&ws, t, NOON).contains_key(*k)).collect::<Vec<_>>();
        let t = made_up_tables();
        assert_eq!(has(json!({}), &t), [""; 0]);
        let odd = json!({ "Invasions": [{ "New": 1 }], "DailyDeals": {}, "SeasonInfo": { "ActiveChallenges": 3 }, "EndlessXpSchedule": [{ "CategoryChoices": [] }], "Goals": [{ "New": 1 }] });
        assert_eq!(has(odd, &t), [""; 0], "another layout");
        assert_eq!(has(json!({ "Invasions": [], "Goals": [] }), &t), ["invasions", "events"], "none running, and known to be");
        // Without the table that names things, a reward or a deal would be a guess: only the
        // Circuit, whose picks the file itself names.
        let whole = json!({
            "Invasions": [{ "_id": { "$oid": "i" }, "Node": "SolNode1", "Count": 0, "Goal": 10 }], "Goals": [],
            "DailyDeals": [{ "StoreItem": "/Lotus/X", "Activation": at(NOON - HOUR), "Expiry": at(NOON + HOUR), "OriginalPrice": 2, "SalePrice": 1 }],
            "SeasonInfo": { "Expiry": at(NOON + HOUR), "ActiveChallenges": [] },
            "EndlessXpSchedule": [{ "Activation": at(MONDAY), "Expiry": at(MONDAY + 168 * HOUR), "CategoryChoices": [{ "Category": "EXC_NORMAL", "Choices": ["Mag"] }] }]
        });
        assert_eq!(has(whole.clone(), &t), PARTS);
        for none in [Value::Null, json!({})] {
            let mut unnamed = t.clone();
            unnamed["names"] = none;
            assert_eq!(has(whole.clone(), &unnamed), ["duviriCycle"]);
        }
    }

    #[test]
    fn a_syndicate_not_known_yet_keeps_its_own_name() {
        let run = |tag: &str, jobs: Value| json!({ "Tag": tag, "Activation": at(NOON - HOUR), "Expiry": at(NOON + HOUR), "Jobs": jobs });
        let job = json!([{ "jobType": "/Lotus/Types/Gameplay/New/Jobs/Fresh", "minEnemyLevel": 70, "maxEnemyLevel": 75, "xpAmounts": [10, 20] }]);
        let mut next = run("BrandNewSyndicate", job.clone());
        next["Activation"] = at(NOON + HOUR);
        next["Expiry"] = at(NOON + 3 * HOUR);
        let ws = json!({ "SyndicateMissions": [run("BrandNewSyndicate", job.clone()), next, run("QuietSyndicate", json!([])), run("CetusSyndicate", job)] });
        let s = syndicates(&ws, &json!({}), NOON);
        assert_eq!(s.iter().map(|x| x["syndicate"].as_str().unwrap()).collect::<Vec<_>>(), ["Ostrons", "BrandNewSyndicate"], "once, the rotation running; one with no jobs has no board");
        assert_eq!((s[1]["expiry"].as_str(), s[1]["jobs"][0]["enemyLevels"].clone()), (Some("2026-11-04T13:00:00.000Z"), json!([70, 75])));
    }

    /// A copy kept from before the names were is read again once, and holds after that.
    #[test]
    fn a_copy_without_the_names_is_read_again() {
        let dir = scratch("names");
        let asked = std::cell::RefCell::new(Vec::new());
        let mut before = old_copy();
        before["at"] = json!(now());
        before.as_object_mut().unwrap().remove("names");
        fs::write(dir.join(TABLES), serde_json::to_vec(&before).unwrap()).unwrap();
        let t = tables_with(&dir, downloads(&[], &asked)).unwrap();
        assert!(t["names"].is_object());
        asked.borrow_mut().clear();
        tables_with(&dir, downloads(&[], &asked)).unwrap();
        assert!(asked.borrow().is_empty(), "{:?}", asked.borrow());
        let _ = fs::remove_dir_all(dir);
    }

    /// One of everything that names a place, as each source gives what its tables lack: the API the
    /// bare id (for the enemy too) and the mission's key without "MT_", the game's file the key.
    fn at_a_new_place() -> Map<String, Value> {
        json!({
            "fissures": [
                { "id": "api", "node": "NewNode1", "missionType": "Convoy_defense", "enemy": "NewNode1" },
                { "id": "game", "node": "NewNode1", "missionType": "MT_CONVOY_DEFENSE", "enemy": "" },
                { "id": "storm", "node": "NewNode1", "missionType": "NewNode1", "enemy": "NewNode1", "isStorm": true }
            ],
            "alerts": [{ "id": "a", "mission": { "node": "NewNode1", "type": "Convoy_defense", "faction": "FC_NEW_FOE" } }],
            "invasions": [{ "id": "i", "node": "NewNode1", "attacker": { "faction": "FC_NEW_FOE" }, "defender": { "faction": "Corpus" } }],
            "events": [{ "id": "e", "node": "NewNode1" }, { "id": "nowhere" }],
            "sortie": { "variants": [{ "node": "NewNode1", "missionType": "MT_CONVOY_DEFENSE" }], "missions": [] },
            "archonHunt": { "missions": [{ "node": "NewNode1", "type": "Convoy_defense" }] },
            "voidTrader": { "location": "NewNode1" },
            "archimedeas": [{ "missions": [{ "missionType": "Convoy_defense", "faction": "FC_NEW_FOE" }, { "missionType": "MT_CONVOY_DEFENSE" }] }, { "id": "none listed" }]
        }).as_object().cloned().unwrap()
    }

    /// `at_a_new_place` once named: the place, the mission, a storm's mission, and the enemy.
    fn all_named(place: &str, mission: &str, storm: &str, enemy: &str) -> Value {
        let mut world = json!({
            "fissures": [
                { "id": "api", "node": place, "missionType": mission, "enemy": enemy },
                { "id": "game", "node": place, "missionType": mission, "enemy": enemy },
                { "id": "storm", "node": place, "missionType": storm, "enemy": enemy, "isStorm": true }
            ],
            "alerts": [{ "id": "a", "mission": { "node": place, "type": mission, "faction": "New Foe" } }],
            "invasions": [{ "id": "i", "node": place, "attacker": { "faction": "New Foe" }, "defender": { "faction": "Corpus" } }],
            "events": [{ "id": "e", "node": place }, { "id": "nowhere" }],
            "sortie": { "variants": [{ "node": place, "missionType": mission }], "missions": [] },
            "archonHunt": { "missions": [{ "node": place, "type": mission }] },
            "voidTrader": { "location": place },
            "archimedeas": [{ "missions": [{ "missionType": mission, "faction": "New Foe" }, { "missionType": mission }] }, { "id": "none listed" }]
        });
        // A fissure named from the tables also says what its mission was called before.
        for f in world["fissures"].as_array_mut().unwrap().iter_mut().filter(|f| f["missionType"] == "Convoy") {
            f["missionWords"] = json!(["Convoy defense"]);
        }
        world
    }

    /// The two tables that name places and missions, with the new ones in them; counts the requests.
    fn caught_up<'a>(asked: &'a std::cell::RefCell<Vec<String>>) -> impl Fn(&str) -> Result<Value, String> + 'a {
        move |url: &str| {
            asked.borrow_mut().push(url.to_string());
            Ok(match url {
                NODES => json!({ "NewNode1": { "value": "Example Reach (Newworld)", "enemy": "New Folk", "type": "Convoy" } }),
                MISSIONS => json!({ "MT_CONVOY_DEFENSE": { "value": "Convoy" } }),
                _ => panic!("only the two tables that name places and missions: {url}"),
            })
        }
    }

    #[test]
    fn a_new_place_is_said_in_plain_words_until_its_name_is_known() {
        let mut out = at_a_new_place();
        name_places_with(None, &mut out, now(), |u| panic!("nowhere to keep it, so not asked: {u}"));
        assert_eq!(Value::Object(out), all_named("New place", "Convoy defense", "Unknown", ""));
    }

    #[test]
    fn a_name_the_kept_tables_lack_has_them_read_again_at_once_and_then_seldom() {
        let dir = scratch("new-place");
        let asked = std::cell::RefCell::new(Vec::new());
        let at = now();
        let mut kept = old_copy();
        // Two days old: good for five more, but without the new place.
        kept["at"] = json!(at - 2 * 24 * 3600);
        let put = |c: &Value| fs::write(dir.join(TABLES), serde_json::to_vec(c).unwrap()).unwrap();
        let run = |when: u64, get: &dyn Fn(&str) -> Result<Value, String>| {
            let mut out = at_a_new_place();
            name_places_with(Some(&dir), &mut out, when, get);
            Value::Object(out)
        };
        let named = all_named("Example Reach (Newworld)", "Convoy", "Convoy", "New Folk");
        let plain = all_named("New place", "Convoy defense", "Unknown", "");
        put(&kept);
        assert_eq!(run(at, &caught_up(&asked)), named);
        assert_eq!(*asked.borrow(), [NODES, MISSIONS]);
        let saved: Value = serde_json::from_slice(&fs::read(dir.join(TABLES)).unwrap()).unwrap();
        assert_eq!((&saved["at"], &saved["sorties"], &saved["jobs"], &saved["names"]), (&kept["at"], &kept["sorties"], &kept["jobs"], &kept["names"]), "the other parts keep their own week");
        // Known now: no more requests, however late.
        assert_eq!(run(at + 30 * 24 * 3600, &|u| panic!("asked {u}")), named);

        // Still not in the tables, or the download failing: one try, then none for three hours.
        let fails = downloads(&[NODES, MISSIONS], &asked);
        let lacks = downloads(&[], &asked);
        for get in [&fails as &dyn Fn(&str) -> Result<Value, String>, &lacks] {
            for copy in [Some(&kept), None] {
                match copy {
                    Some(c) => put(c),
                    None => fs::remove_file(dir.join(TABLES)).unwrap(),
                }
                asked.borrow_mut().clear();
                for minutes in [0, 5, 10, 179] {
                    assert_eq!(run(at + minutes * 60, get), plain);
                }
                assert!(asked.borrow().len() <= 2, "{:?}", asked.borrow());
                assert_eq!(run(at + 3 * 3600, &caught_up(&asked)), named, "three hours on they are read again");
            }
        }

        // Tables read an hour ago have what there is to know.
        kept["at"] = json!(at - 3600);
        put(&kept);
        assert_eq!(run(at, &|u| panic!("asked {u}")), plain);
        let _ = fs::remove_dir_all(dir);
    }

    /// The note of a failed try, alone in the file, is not taken for tables.
    #[test]
    fn a_failed_try_leaves_no_tables_behind() {
        let dir = scratch("only-asked");
        let asked = std::cell::RefCell::new(Vec::new());
        let failing = || downloads(&[NODES, MISSIONS], &asked);
        name_places_with(Some(&dir), &mut at_a_new_place(), now(), failing());
        assert!(tables_with(&dir, failing()).is_err());
        assert_eq!(tables_with(&dir, downloads(&[], &asked)).unwrap()["nodes"]["SolNode1"]["value"], "Fresh Node (Mercury)");
        let _ = fs::remove_dir_all(dir);
    }

    /// Fissures and the Sortie as read from the game's own file, end to end.
    #[test]
    fn the_games_file_with_a_place_the_tables_lack() {
        let ws = json!({
            "ActiveMissions": [{ "_id": { "$oid": "f" }, "Expiry": at(NOON + HOUR), "Node": "NewNode1", "MissionType": "MT_CONVOY_DEFENSE", "Modifier": "VoidT1" }],
            "VoidStorms": [{ "_id": { "$oid": "s" }, "Expiry": at(NOON + HOUR), "Node": "NewNode1", "ActiveMissionTier": "VoidT1" }],
            "Sorties": [{ "Expiry": at(NOON + HOUR), "Boss": "", "Variants": [{ "missionType": "MT_CONVOY_DEFENSE", "node": "NewNode1" }] }]
        });
        let mut out = read(&ws, &made_up_tables(), NOON);
        name_places_with(None, &mut out, now(), |u| panic!("asked {u}"));
        let said = |x: &Value| (x["node"].as_str().map(str::to_string), x["missionType"].as_str().map(str::to_string));
        let new = |mission: &str| (Some("New place".to_string()), Some(mission.to_string()));
        assert_eq!((said(&out["fissures"][0]), said(&out["fissures"][1]), said(&out["sortie"]["variants"][0])), (new("Convoy defense"), new("Unknown"), new("Convoy defense")));
    }

    /// A world with its names in: nothing in it is taken for an id, and nothing is asked.
    #[test]
    fn names_are_left_as_they_are() {
        let world = all_named("Kasio's Rest (Neptune Proxima)", "Mobile Defense", "Skirmish", "Corpus");
        let mut out = world.as_object().cloned().unwrap();
        name_places_with(Some(Path::new("/nonexistent")), &mut out, now(), |u| panic!("asked {u}"));
        assert_eq!(Value::Object(out), world);
        for name in ["Miranda", "Earth", "V Prime (Venus)", "Kasio's Rest (Neptune Proxima)", "Hive", "None", ""] {
            assert!(!is_id(name), "{name}");
        }
        for id in ["TauNode156", "MercuryHUB", "ClanNode0", "MT_DEFENSE", "Convoy_defense", "/Lotus/Types/Keys/ExampleKey"] {
            assert!(is_id(id), "{id}");
        }
    }

    /// A world with every place named, one mission of it by `word`, as the API puts a key it lacks.
    fn with_mission(word: &str) -> Map<String, Value> {
        json!({
            "fissures": [{ "id": "f", "node": "Example Reach (Newworld)", "missionType": word, "enemy": "Corpus" }],
            "archonHunt": { "boss": "Archon Example", "missions": [{ "node": "Example Reach (Newworld)", "type": word }] },
            "archimedeas": [{ "missions": [{ "missionType": word }] }]
        }).as_object().cloned().unwrap()
    }

    /// The API writes "MT_EVACUATION", when it lacks it, as a plain word: no id, and not the name.
    #[test]
    fn a_one_word_mission_gets_the_games_name_from_the_kept_table() {
        let dir = scratch("one-word");
        let mut kept = old_copy();
        kept["missions"] = json!({
            "MT_EVACUATION": { "value": "Defection" }, "MT_CAPTURE": { "value": "Capture" }, "MT_ASSAULT": { "value": "Example Assault" }, "MT_RAID": { "value": "Assault" }
        });
        fs::write(dir.join(TABLES), serde_json::to_vec(&kept).unwrap()).unwrap();
        // A word that is a name in the table stays, though another mission's key reads the same; so
        // does one the table has neither way ("Skirmish" is named by its place), and nothing is asked.
        for (word, name) in [("Evacuation", "Defection"), ("Defection", "Defection"), ("Capture", "Capture"), ("Assault", "Assault"), ("Skirmish", "Skirmish")] {
            let mut out = with_mission(word);
            name_places_with(Some(&dir), &mut out, now(), |u| panic!("{word}: asked {u}"));
            let said = [&out["fissures"][0]["missionType"], &out["archonHunt"]["missions"][0]["type"], &out["archimedeas"][0]["missions"][0]["missionType"]];
            assert_eq!(said, [name; 3], "{word}");
        }
        let _ = fs::remove_dir_all(dir);
    }

    /// What a mission was called while it had no name goes along with its fissures, from whichever
    /// source: an alert may be saved under it. Never another mission's name.
    #[test]
    fn a_fissure_says_what_its_mission_was_called_before() {
        let dir = scratch("words-before");
        let mut kept = old_copy();
        kept["missions"] = json!({
            "MT_CONVOY_DEFENSE": { "value": "Convoy" }, "MT_EVACUATION": { "value": "Defection" }, "MT_DEFENSE": { "value": "Defense" },
            "MT_ASSAULT": { "value": "Raid" }, "MT_RAID": { "value": "Assault" }
        });
        fs::write(dir.join(TABLES), serde_json::to_vec(&kept).unwrap()).unwrap();
        for (sent, words) in [("Convoy", json!(["Convoy defense"])), ("Convoy_defense", json!(["Convoy defense"])), ("Evacuation", json!(["Evacuation"])), ("Defection", json!(["Evacuation"])), ("Defense", Value::Null), ("Raid", Value::Null), ("Skirmish", Value::Null)] {
            let mut out = with_mission(sent);
            name_places_with(Some(&dir), &mut out, now(), |u| panic!("{sent}: asked {u}"));
            assert_eq!(out["fissures"][0]["missionWords"], words, "{sent}");
        }
        let _ = fs::remove_dir_all(dir);
    }

    /// A Sortie condition the kept tables lack is said to be unknown; its key is never shown.
    #[test]
    fn a_sortie_condition_is_never_said_by_its_key() {
        let dir = scratch("condition");
        let mut kept = old_copy();
        kept["sorties"]["modifierTypes"] = json!({ "SORTIE_MODIFIER_OLD_EXAMPLE": "Old Example: More" });
        fs::write(dir.join(TABLES), serde_json::to_vec(&kept).unwrap()).unwrap();
        for (sent, name) in [("SORTIE_MODIFIER_OLD_EXAMPLE", "Old Example: More"), ("SORTIE_MODIFIER_NEW_EXAMPLE", "Unknown condition"), ("Augmented Enemy Armor", "Augmented Enemy Armor"), ("", "")] {
            let mut out = json!({ "sortie": { "variants": [{ "modifier": sent, "modifierDescription": sent }, { "node": "Example Reach (Newworld)" }] } }).as_object().cloned().unwrap();
            // The tables that name places and missions have no conditions: not a reason to read them.
            name_places_with(Some(&dir), &mut out, now(), |u| panic!("{sent}: asked {u}"));
            let said = if is_id(sent) { "" } else { sent };
            assert_eq!(out["sortie"]["variants"], json!([{ "modifier": name, "modifierDescription": said }, { "node": "Example Reach (Newworld)" }]), "{sent}");
        }
        let _ = fs::remove_dir_all(dir);
    }

    /// The game's file gives a boss the tables lack by its key, the API by the key in its own words.
    #[test]
    fn a_boss_is_never_said_by_its_key() {
        let dir = scratch("boss");
        let mut kept = old_copy();
        kept["sorties"] = json!({ "bosses": { "SORTIE_BOSS_OLD_EXAMPLE": { "name": "Old Example" } } });
        fs::write(dir.join(TABLES), serde_json::to_vec(&kept).unwrap()).unwrap();
        for (sent, name) in [
            ("SORTIE_BOSS_OLD_EXAMPLE", "Old Example"), ("Old_example", "Old Example"), ("SORTIE_BOSS_NEW", "Unknown boss"), ("New_example", "Unknown boss"),
            ("Kela De Thaym", "Kela De Thaym"), ("Jackal", "Jackal"), ("", "")
        ] {
            let mut out = json!({ "sortie": { "boss": sent }, "archonHunt": { "boss": sent } }).as_object().cloned().unwrap();
            // The tables that name places and missions have no bosses: not a reason to read them.
            name_places_with(Some(&dir), &mut out, now(), |u| panic!("{sent}: asked {u}"));
            assert_eq!((&out["sortie"]["boss"], &out["archonHunt"]["boss"]), (&json!(name), &json!(name)), "{sent}");
        }
        let _ = fs::remove_dir_all(dir);
    }
}
