//! orbiter's "Detailed logging for one game session" (Settings, Developer options): while it is
//! on, a release build's log file also keeps TennoScope's own debug lines (the reward screen
//! reader's `[DEBUG-card]`, `[DEBUG-capture]`, `[DEBUG-recognition]` and the game reader's), which
//! it otherwise trims to Info. A debug build keeps them always.
//! The switch comes in orbiter's overlay settings (`detailedLogging`), read every few seconds
//! with the status; orbiter turns it off at its own next start. Missing or not `true`: off.
//! TennoScope's own start counts as a new session too: the settings it finds then (left from an
//! earlier one) keep it off, until orbiter writes them again. The level in use goes back in the status file (`log_level`), for orbiter's Copy
//! diagnostics.

use std::sync::{
    Mutex,
    atomic::{AtomicBool, Ordering},
};

/// The key in orbiter's overlay settings.
pub const SWITCH_KEY: &str = "detailedLogging";

/// TennoScope's own crates, the ones its logger sets to Debug (`level_for`): their log targets,
/// and their modules' (`app_lib::reward_ocr`). `game_watch` is the reward reader and game monitor
/// once they are a crate of their own. Other crates' debug lines stay out.
const OWN: [&str; 6] = ["app_lib", "game_watch", "tennoscope", "app_core", "warframe_acquisition", "warframe_market"];

static DETAILED: AtomicBool = AtomicBool::new(false);

fn switch_in(prefs: Option<&serde_json::Value>) -> bool {
    prefs.and_then(|p| p.get(SWITCH_KEY)).and_then(serde_json::Value::as_bool) == Some(true)
}

/// The overlay settings as they were when TennoScope started, until orbiter writes others.
static AT_START: Mutex<Option<Option<serde_json::Value>>> = Mutex::new(None);

/// At TennoScope's start: off, whatever the settings left from an earlier session say.
pub fn start() {
    if let Ok(mut at_start) = AT_START.lock() {
        *at_start = Some(crate::orbiter_bridge::overlay_prefs());
    }
    DETAILED.store(false, Ordering::Relaxed);
}

/// Whether the switch is on: off while the settings are still the ones found at start.
fn on_now(at_start: &mut Option<Option<serde_json::Value>>, prefs: Option<serde_json::Value>) -> bool {
    if at_start.as_ref().is_some_and(|first| *first == prefs) {
        return false;
    }
    *at_start = None;
    switch_in(prefs.as_ref())
}

/// Reads orbiter's switch again, with each status.
pub fn follow_switch() {
    let prefs = crate::orbiter_bridge::overlay_prefs();
    let on = match AT_START.lock() {
        Ok(mut at_start) => on_now(&mut at_start, prefs),
        Err(_) => false,
    };
    if DETAILED.swap(on, Ordering::Relaxed) != on {
        log::info!("[reader-log] TennoScope logs at {} (orbiter's Detailed logging)", if on { "debug" } else { "info" });
    }
}

/// Whether a release build's log file keeps this line: Info and above always, TennoScope's own
/// debug lines while the switch is on.
pub fn file_keeps(metadata: &log::Metadata) -> bool {
    keeps(metadata.level(), metadata.target(), DETAILED.load(Ordering::Relaxed))
}

fn keeps(level: log::Level, target: &str, detailed: bool) -> bool {
    level <= log::Level::Info
        || (detailed
            && level <= log::Level::Debug
            && OWN.iter().any(|own| {
                target.strip_prefix(own).is_some_and(|rest| rest.is_empty() || rest.starts_with("::"))
            }))
}

/// The level TennoScope's own lines reach its log file at: "debug" or "info".
pub fn level_name() -> &'static str {
    if cfg!(debug_assertions) || DETAILED.load(Ordering::Relaxed) {
        "debug"
    } else {
        "info"
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn the_settings_found_at_start_keep_it_off_until_orbiter_writes_new_ones() {
        let left = Some(json!({ "detailedLogging": true, "scale": 1 }));
        let mut at_start = Some(left.clone());
        assert!(!on_now(&mut at_start, left.clone()));
        assert!(!on_now(&mut at_start, left.clone()), "still the same file");
        // orbiter wrote again (its start turns it off), then the player turned it on.
        assert!(!on_now(&mut at_start, Some(json!({ "detailedLogging": false, "scale": 1 }))));
        assert!(at_start.is_none());
        assert!(on_now(&mut at_start, left.clone()));
        // No file at start, then one that says true: written after the start, so followed.
        let mut at_start = Some(None);
        assert!(on_now(&mut at_start, left));
    }

    #[test]
    fn the_switch_is_on_only_when_orbiter_says_true() {
        assert!(switch_in(Some(&json!({ "detailedLogging": true }))));
        assert!(!switch_in(Some(&json!({ "detailedLogging": false }))));
        assert!(!switch_in(Some(&json!({ "detailedLogging": "yes" }))));
        assert!(!switch_in(Some(&json!({}))));
        assert!(!switch_in(None));
    }

    #[test]
    fn only_tennoscopes_own_debug_lines_are_let_through_while_on() {
        use log::Level::*;
        for detailed in [false, true] {
            assert!(keeps(Info, "app_lib", detailed));
            assert!(keeps(Warn, "wry", detailed));
            assert!(keeps(Warn, "warframe_acquisition::authorization", detailed));
            assert!(!keeps(Trace, "app_lib::reward_ocr", detailed));
            assert!(!keeps(Debug, "wry::webview", detailed));
            assert!(!keeps(Debug, "app_library", detailed));
        }
        assert!(!keeps(Debug, "app_lib::reward_ocr", false));
        assert!(keeps(Debug, "app_lib::reward_ocr", true));
        assert!(keeps(Debug, "warframe_acquisition::authorization", true));
        assert!(keeps(Debug, "tennoscope", true));
        assert!(keeps(Debug, "game_watch::reward_recognition", true));
        assert!(!keeps(Debug, "game_watch::reward_recognition", false));
        assert!(!keeps(Debug, "game_watcher", true));
    }
}
