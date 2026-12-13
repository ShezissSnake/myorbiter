//! orbiter's "Detailed logging for one game session" (Settings, Developer options): while it is
//! on, a release build's log file also keeps TennoScope's own debug lines (the reward screen
//! reader's `[DEBUG-card]`, `[DEBUG-capture]`, `[DEBUG-recognition]` and the game reader's), which
//! it otherwise trims to Info. A debug build keeps them always.
//! The switch comes in orbiter's overlay settings (`detailedLogging`), read at start and every few
//! seconds with the status; orbiter turns it off at its own next start. Missing or not `true`:
//! off. The level in use goes back in the status file (`log_level`), for orbiter's Copy
//! diagnostics.

use std::sync::atomic::{AtomicBool, Ordering};

/// The key in orbiter's overlay settings.
pub const SWITCH_KEY: &str = "detailedLogging";

/// TennoScope's own crates, the ones its logger sets to Debug (`level_for`): their log targets,
/// and their modules' (`app_lib::reward_ocr`). Other crates' debug lines stay out.
const OWN: [&str; 5] = ["app_lib", "tennoscope", "app_core", "warframe_acquisition", "warframe_market"];

static DETAILED: AtomicBool = AtomicBool::new(false);

fn switch_in(prefs: Option<&serde_json::Value>) -> bool {
    prefs.and_then(|p| p.get(SWITCH_KEY)).and_then(serde_json::Value::as_bool) == Some(true)
}

/// Reads orbiter's switch again: at start, and with each status.
pub fn follow_switch() {
    let on = switch_in(crate::orbiter_bridge::overlay_prefs().as_ref());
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
    }
}
