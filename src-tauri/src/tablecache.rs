//! What the three table readers share (`relicdata.rs`, `recipes.rs`, `fissures.rs`): the clock,
//! the rule for when a saved table still holds, and the read of one JSON answer. Each reader keeps
//! its own addresses, its own length of time and its own time limits.

use serde_json::Value;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// Seconds since 1970 by the system clock; 0 if it reads earlier.
pub(crate) fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// A table saved (or checked) at `at` still holds at `now` for `ttl` seconds. One stamped later
/// than now (the clock ran ahead then, and was set right since) is old: else it would hold until
/// real time caught up, and `ttl` more.
pub(crate) fn fresh(at: u64, now: u64, ttl: u64) -> bool {
    at <= now && now - at < ttl
}

/// The JSON answer at `url`, given up after `timeout` seconds. Built on `crate::request`, so it
/// names MyOrbiter as every request does, and read up to `crate::MAX_BODY`. An error names the
/// address.
pub(crate) fn get(url: &str, timeout: u64) -> Result<Value, String> {
    crate::request("GET", url)
        .timeout(Duration::from_secs(timeout))
        .call()
        .map_err(|e| format!("{url}: {e}"))
        .and_then(|r| crate::json_reply(r).map_err(|e| format!("{url}: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_table_holds_until_its_time_is_up_and_a_stamp_ahead_is_old() {
        let t = 1_800_000_000;
        let ttl = 3600;
        // Fresh: saved now, and a second before the limit.
        assert!(fresh(t, t, ttl), "saved this second");
        assert!(fresh(t, t + ttl - 1, ttl), "a second before the limit");
        // Exactly at the limit, and past it: old.
        assert!(!fresh(t, t + ttl, ttl), "exactly at the limit");
        assert!(!fresh(t, t + 30 * 24 * 3600, ttl), "a month on");
        // Stamped while the clock ran ahead, then set right: old at once, not fresh until real time catches up.
        assert!(!fresh(t + 1, t, ttl), "a second ahead");
        assert!(!fresh(t + 30 * 24 * 3600, t, ttl), "a month ahead");
        // A stamp ahead by more than the whole length is old too, with no overflow on the way.
        assert!(!fresh(u64::MAX, t, ttl), "as far ahead as a stamp can be");
    }
}
