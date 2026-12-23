//! Foundry recipes: what every blueprint takes, parts' own blueprints included (a Systems
//! blueprint takes Morphics, Plastids, Salvage…), which the item catalog doesn't carry. Without
//! them MyOrbiter only knew a warframe's own blueprint, so a frame whose part blueprints you held
//! read "build it" even when building those parts needed resources from an event.
//!
//! Read from warframe-public-export-plus (DE's public export with names and rarities filled in,
//! MIT) on GitHub, at most once a week, and kept compact in MyOrbiter's config folder:
//! `{ checkedAt, recipes: { result: { c: credits, i: [[path, count]] } }, names: { path: { n, img, r, k } } }`
//! where a name's `r` is the game's rarity (COMMON, UNCOMMON, RARE) and `k` is "chart" for the
//! star chart's resources and "world" for anything else (open worlds, events, fishing, mining).
use serde_json::{json, Map, Value};
use std::fs;
use std::path::Path;
use crate::tablecache::{fresh, now};

const EXPORT: &str = "https://raw.githubusercontent.com/calamity-inc/warframe-public-export-plus/senpai";
const FRESH: u64 = 7 * 24 * 3600;
const FILE: &str = "recipe-data.json";

/// Each export file, given up after 90 s.
fn get(url: &str) -> Result<Value, String> {
    crate::tablecache::get(url, 90)
}

/// Star-chart resources (Ferrite, Orokin Cell, Morphics…) live under MiscItems; the rest (Narmer
/// Isoplast, Lazulite Toroid, fish and gems) come from open worlds and events.
fn kind(path: &str) -> &'static str {
    if path.starts_with("/Lotus/Types/Items/MiscItems/") || path.starts_with("/Lotus/Types/Items/Research/") {
        "chart"
    } else {
        "world"
    }
}

fn compact(recipes: &Value, resources: &Value, dict: &Value) -> Value {
    let mut out = Map::new();
    let mut used = std::collections::BTreeSet::new();
    for r in recipes.as_object().into_iter().flat_map(|o| o.values()) {
        let Some(result) = r["resultType"].as_str() else { continue };
        let ingredients: Vec<Value> = r["ingredients"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|i| {
                let t = i["ItemType"].as_str()?;
                used.insert(t.to_string());
                Some(json!([t, i["ItemCount"].as_u64().unwrap_or(1)]))
            })
            .collect();
        if ingredients.is_empty() {
            continue;
        }
        // Several blueprints can make the same thing (a market one and a clan one): the first is kept.
        out.entry(result.to_string()).or_insert_with(|| json!({ "c": r["buildPrice"].as_u64().unwrap_or(0), "i": ingredients }));
    }
    let mut names = Map::new();
    for path in used {
        let Some(res) = resources.get(&path) else { continue };
        let Some(name) = res["name"].as_str().and_then(|k| dict[k].as_str()) else { continue };
        let img = res["icon"].as_str().and_then(|i| i.rsplit('/').next()).unwrap_or("");
        names.insert(path.clone(), json!({ "n": name, "img": img, "r": res["rarity"].as_str().unwrap_or(""), "k": kind(&path) }));
    }
    json!({ "checkedAt": now(), "recipes": out, "names": names })
}

/// The recipes: from the cache while it's under a week old (or when GitHub can't be reached),
/// else read again. Errors only when there's nothing at all.
pub fn recipe_data(dir: &Path) -> Result<Value, String> {
    recipe_data_with(dir, get)
}

/// `recipe_data`, with `get` for each download.
fn recipe_data_with(dir: &Path, get: impl Fn(&str) -> Result<Value, String>) -> Result<Value, String> {
    let path = dir.join(FILE);
    let cached: Option<Value> = fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok());
    if let Some(c) = &cached {
        if fresh(c["checkedAt"].as_u64().unwrap_or(0), now(), FRESH) {
            return Ok(c.clone());
        }
    }
    let fetched = (|| -> Result<Value, String> {
        let recipes = get(&format!("{EXPORT}/ExportRecipes.json"))?;
        let resources = get(&format!("{EXPORT}/ExportResources.json"))?;
        let dict = get(&format!("{EXPORT}/dict.en.json"))?;
        Ok(compact(&recipes, &resources, &dict))
    })();
    // Too few recipes, or recipes whose resources have no names (the resource list or the names
    // file answered `{}`), never replace a copy that has them: it stays as it was, checked now, so
    // the exports are asked for again in a week, not at every call. With no such copy, enough
    // recipes are what there is, and are kept as before.
    let named = |v: &Value| v["names"].as_object().is_some_and(|n| !n.is_empty());
    let kept_usable = cached.as_ref().is_some_and(|c| named(c));
    match fetched {
        Ok(v) if v["recipes"].as_object().is_some_and(|o| o.len() > 100) && (named(&v) || !kept_usable) => {
            let _ = fs::create_dir_all(dir);
            let _ = crate::write_atomic(&path, &serde_json::to_vec(&v).unwrap_or_default(), false);
            Ok(v)
        }
        Ok(_) if kept_usable => {
            log::warn!(target: "myorbiter::app", "recipes: the export came back with too few recipes or no names; the copy kept from before stays");
            let mut c = cached.unwrap_or_default();
            c["checkedAt"] = json!(now());
            let _ = crate::write_atomic(&path, &serde_json::to_vec(&c).unwrap_or_default(), false);
            Ok(c)
        }
        Ok(_) => cached.ok_or_else(|| "The recipes came back empty".to_string()),
        Err(e) => cached.ok_or(e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A download larger than `MAX_BODY` ends in an error, and the copy on disk is used. Against a
    /// server on this machine.
    #[test]
    fn an_answer_over_the_limit_is_an_error() {
        let addr = crate::test_http::serve_padded(crate::MAX_BODY as usize + 2);
        assert!(get(&addr).is_err());
        let (addr, served) = crate::test_http::serve_once(r#"{"/Lotus/Types/Recipes/Example": {}}"#);
        assert!(get(&addr).unwrap()["/Lotus/Types/Recipes/Example"].is_object());
        served.join().unwrap();
    }

    #[test]
    fn a_check_stamped_in_the_future_is_old() {
        let t = 1_800_000_000;
        assert!(fresh(t, t, FRESH) && fresh(t, t + FRESH - 1, FRESH), "fresh for FRESH after the check");
        assert!(!fresh(t, t + FRESH, FRESH), "then old");
        // Stamped while the clock ran ahead, then set right: old at once, not fresh until real time catches up.
        assert!(!fresh(t + 1, t, FRESH), "a second ahead");
        assert!(!fresh(t + 30 * 24 * 3600, t, FRESH), "a month ahead");
    }

    /// A folder of its own for one test, empty.
    fn scratch(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("myorbiter-recipes-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// Stands in for the three export files: 120 recipes that each take Rubedo, Rubedo's entry and
    /// its name. `bad` names a file that answers `{}`.
    fn exports(bad: Option<&'static str>) -> impl Fn(&str) -> Result<Value, String> {
        move |url: &str| {
            let file = url.rsplit('/').next().unwrap_or(url);
            if Some(file) == bad {
                return Ok(json!({}));
            }
            Ok(match file {
                "ExportRecipes.json" => Value::Object(
                    (0..120)
                        .map(|n| (format!("/Lotus/Types/Recipes/Example{n}Blueprint"), json!({ "resultType": format!("/Lotus/Types/Example{n}"), "buildPrice": 1000, "ingredients": [{ "ItemType": "/Lotus/Types/Items/MiscItems/Rubedo", "ItemCount": 2 }] })))
                        .collect(),
                ),
                "ExportResources.json" => json!({ "/Lotus/Types/Items/MiscItems/Rubedo": { "name": "/Lotus/Language/R", "icon": "/Lotus/Interface/Icons/Rubedo.png", "rarity": "UNCOMMON" } }),
                "dict.en.json" => json!({ "/Lotus/Language/R": "Rubedo" }),
                _ => panic!("not one of the export files: {url}"),
            })
        }
    }

    /// The resource list or the names answer empty, so no resource would have a name: the copy on
    /// disk, a week and a day old, stays as it was and is what's used, checked now so it holds its
    /// week. A good answer is kept.
    #[test]
    fn exports_with_no_names_never_replace_the_copy_on_disk() {
        let dir = scratch("no-names");
        let good = recipe_data_with(&dir, exports(None)).unwrap();
        assert_eq!(good["names"]["/Lotus/Types/Items/MiscItems/Rubedo"]["n"], "Rubedo", "a good answer is kept");
        let mut old: Value = serde_json::from_slice(&fs::read(dir.join(FILE)).unwrap()).unwrap();
        assert_eq!(old, good);
        old["checkedAt"] = json!(now() - 8 * 24 * 3600);
        let unstamped = |c: &Value| {
            let mut c = c.clone();
            c.as_object_mut().map(|o| o.remove("checkedAt"));
            c
        };
        for bad in ["ExportResources.json", "dict.en.json"] {
            fs::write(dir.join(FILE), serde_json::to_vec(&old).unwrap()).unwrap();
            assert_eq!(unstamped(&recipe_data_with(&dir, exports(Some(bad))).unwrap()), unstamped(&old), "{bad} answered empty: the copy on disk");
            let saved: Value = serde_json::from_slice(&fs::read(dir.join(FILE)).unwrap()).unwrap();
            assert_eq!(unstamped(&saved), unstamped(&old), "{bad} answered empty: kept as it was");
            // Checked now: it holds its week, and the next call asks for nothing.
            assert_eq!(unstamped(&recipe_data_with(&dir, |url: &str| -> Result<Value, String> { panic!("asked {url} again") }).unwrap()), unstamped(&old), "{bad}");
        }
        let _ = fs::remove_dir_all(dir);
    }

    /// With no copy on disk, recipes with no names are handled as they always were: they're what
    /// there is, so they're used and written.
    #[test]
    fn exports_with_no_names_and_no_copy_are_used_as_before() {
        let dir = scratch("no-names-first");
        let v = recipe_data_with(&dir, exports(Some("dict.en.json"))).unwrap();
        assert_eq!((v["recipes"].as_object().map(|o| o.len()), v["names"].clone()), (Some(120), json!({})));
        let saved: Value = serde_json::from_slice(&fs::read(dir.join(FILE)).unwrap()).unwrap();
        assert_eq!(saved, v, "written, as before");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn compact_keeps_ingredients_and_names_resources() {
        let recipes = json!({
            "/Lotus/Types/Recipes/WarframeRecipes/IronframeChassisBlueprint": {
                "resultType": "/Lotus/Types/Recipes/WarframeRecipes/IronframeChassisComponent", "buildPrice": 15000,
                "ingredients": [
                    { "ItemType": "/Lotus/Types/Gameplay/Venus/Resources/ArachnoidCamperTerraItem", "ItemCount": 2 },
                    { "ItemType": "/Lotus/Types/Items/MiscItems/Rubedo", "ItemCount": 2300 }
                ]
            },
            "/Lotus/Types/Game/Nothing": { "resultType": "/Lotus/Types/Game/X", "ingredients": [] }
        });
        let resources = json!({
            "/Lotus/Types/Gameplay/Venus/Resources/ArachnoidCamperTerraItem": { "name": "/Lotus/Language/T", "icon": "/Lotus/Interface/Icons/CrpArachnoidPowerCoreCamperTerra.png", "rarity": "RARE" },
            "/Lotus/Types/Items/MiscItems/Rubedo": { "name": "/Lotus/Language/R", "icon": "/Lotus/Interface/Icons/Rubedo.png", "rarity": "UNCOMMON" }
        });
        let dict = json!({ "/Lotus/Language/T": "Lazulite Toroid", "/Lotus/Language/R": "Rubedo" });
        let v = compact(&recipes, &resources, &dict);
        let r = &v["recipes"]["/Lotus/Types/Recipes/WarframeRecipes/IronframeChassisComponent"];
        assert_eq!(r["c"], 15000);
        assert_eq!(r["i"][1], json!(["/Lotus/Types/Items/MiscItems/Rubedo", 2300]));
        assert!(v["recipes"].get("/Lotus/Types/Game/X").is_none(), "nothing to build from: left out");
        let t = &v["names"]["/Lotus/Types/Gameplay/Venus/Resources/ArachnoidCamperTerraItem"];
        assert_eq!((t["n"].as_str(), t["img"].as_str(), t["k"].as_str()), (Some("Lazulite Toroid"), Some("CrpArachnoidPowerCoreCamperTerra.png"), Some("world")));
        assert_eq!(v["names"]["/Lotus/Types/Items/MiscItems/Rubedo"]["k"], "chart");
    }
}
