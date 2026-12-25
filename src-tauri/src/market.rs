//! warframe.market account access: sign-in, your sell orders, order books.
//!
//! MyOrbiter keeps its own sign-in and never reads the token TennoScope stores. The token lives in
//! the system keyring (KWallet / GNOME Keyring through the Secret Service) and is renewed from
//! the `Authorization` header warframe.market sends back on use.
//!
//! Every request goes through one gate that keeps at least `MIN_GAP` between calls, so a long
//! repricing pass stays inside warframe.market's limit of about three requests a second. Contract
//! requests (riven auctions) also share a budget of `CONTRACTS_PER_MINUTE`.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

const V1: &str = "https://api.warframe.market/v1";
const V2: &str = "https://api.warframe.market/v2";
pub(crate) const MIN_GAP: Duration = Duration::from_millis(400);
// The keyring entry goes by the bundle identifier. One kept under the identifier before the rename
// (dev.orbiter.app) isn't read: that sign-in is made once more. A sign-out removes it
// (`TokenStore::clear`).
const KEYRING_SERVICE: &str = crate::datamove::ID;
const KEYRING_USER: &str = "warframe.market";
/// The sign-in's file in the config folder, where there is no keyring (written by `write_atomic`,
/// by way of `.market-token.<pid>.<n>.tmp`).
pub const TOKEN_FILE: &str = "market-token";
/// What the page shows when a sign-out leaves the sign-in where the next start would find it.
const KEPT_IN_KEYRING: &str = "Not signed out: MyOrbiter couldn't remove its sign-in from the system keyring (it is locked, or didn't answer), so it would sign in with it again at its next start. Unlock the keyring and sign out again, or delete dev.myorbiter.app / warframe.market from the keyring by hand.";
const KEPT_IN_FILE: &str = "Not signed out: MyOrbiter couldn't delete its sign-in file (market-token in its config folder), so it would sign in with it again at its next start. Sign out again, or delete that file by hand with MyOrbiter closed.";
/// What the page shows when the sign-out happened but the entry under the old name stayed.
const OLD_NAME_KEPT: &str = "Signed out, but the sign-in kept under MyOrbiter's name before the rename is still in the system keyring (it is locked, or didn't answer). MyOrbiter doesn't read it; to remove it, delete dev.orbiter.app / warframe.market from the keyring by hand.";
/// What the page shows when the sign-out happened with no keyring answering: what an entry kept
/// there before would do, if there is one. A player without a keyring sees it at every sign-out.
const NO_KEYRING_ANSWERED: &str = "Signed out. No system keyring answered, so a sign-in MyOrbiter kept in one before, if there is one, is still there: under dev.myorbiter.app / warframe.market it would sign MyOrbiter in again at its next start; under dev.orbiter.app (the name before the rename) it isn't read. Without a keyring on this computer there is nothing more to do; with one, delete those entries from it by hand, or sign out again if MyOrbiter starts signed in.";
/// What the page shows when the sign-out happened from the file while the keyring answered but
/// wouldn't let an entry go (locked, or nowhere to keep one): what an entry kept there before would
/// do, if there is one.
const KEYRING_REFUSED: &str = "Signed out. The system keyring wouldn't let MyOrbiter remove a sign-in kept in it before, if there is one (it is locked, or has nowhere to keep one): under dev.myorbiter.app / warframe.market it would sign MyOrbiter in again at its next start; under dev.orbiter.app (the name before the rename) it isn't read. To remove them, unlock the keyring and delete those entries by hand, or sign out again if MyOrbiter starts signed in.";
/// warframe.market's WebSocket: the live feed of new orders (feed.rs) and your status (presence.rs).
const SOCKET: &str = "wss://ws.warframe.market/socket";
/// The socket refuses connections that don't ask for this subprotocol.
const SUBPROTOCOL: &str = "wfm";

/// Every HTTP request to warframe.market starts here: `crate::request`, which names MyOrbiter in
/// the User-Agent (`MyOrbiter/<version> (+<repository>)`), as warframe.market's rules ask.
fn request(method: &str, url: &str) -> ureq::Request {
    crate::request(method, url)
}

/// The request that opens warframe.market's socket, for the live feed and the status alike: its
/// subprotocol and the same User-Agent as the API. A connection that says nothing about itself is
/// turned away (403) before it can sign in.
pub(crate) fn socket_request() -> Result<tungstenite::handshake::client::Request, tungstenite::Error> {
    use tungstenite::client::IntoClientRequest;
    use tungstenite::http::HeaderValue;
    let mut request = SOCKET.into_client_request()?;
    request.headers_mut().insert("Sec-WebSocket-Protocol", HeaderValue::from_static(SUBPROTOCOL));
    let agent = HeaderValue::from_str(&crate::user_agent()).map_err(|e| tungstenite::Error::HttpFormat(e.into()))?;
    request.headers_mut().insert("User-Agent", agent);
    Ok(request)
}

static LAST_CALL: Mutex<Option<Instant>> = Mutex::new(None);

/// Which platform's market MyOrbiter reads and lists on: "pc", "xbox", "ps4", "switch" or "mobile"
/// (warframe.market's names). Set from Settings, or from your signed-in profile.
static PLATFORM: std::sync::RwLock<&'static str> = std::sync::RwLock::new("pc");
pub const PLATFORMS: [&str; 5] = ["pc", "xbox", "ps4", "switch", "mobile"];

pub fn platform() -> &'static str {
    *PLATFORM.read().unwrap_or_else(|e| e.into_inner())
}

/// warframe.market's own name for a platform, if it is one.
fn known_platform(name: &str) -> Option<&'static str> {
    PLATFORMS.iter().find(|p| **p == name).copied()
}

/// The platform a change to an order was asked on, as the page names it; an unknown one sends nothing.
fn asked_on(name: &str) -> Result<&'static str, MarketError> {
    known_platform(name).ok_or_else(|| MarketError::Rejected(format!("unknown platform {name}")))
}

/// Switches platform; anything warframe.market doesn't know is refused.
pub fn set_platform(name: &str) -> Result<(), String> {
    let p = known_platform(name).ok_or_else(|| format!("Unknown platform {name}"))?;
    *PLATFORM.write().unwrap_or_else(|e| e.into_inner()) = p;
    Ok(())
}

/// After warframe.market says "too many requests": until then, calls go out further apart.
static SLOW_UNTIL: Mutex<Option<Instant>> = Mutex::new(None);
/// The gap while slowed down, and for how long after the last "too many requests".
const SLOW_GAP: Duration = Duration::from_millis(1500);
const SLOW_FOR: Duration = Duration::from_secs(90);

/// The last step before a request goes: the general gap, then (with the turn held, so nothing
/// else goes meanwhile) warframe.market's deadline once more, since a request that waited
/// (for the gap, the change cap or a contract slot) may have done so past another's 429, and a
/// contract request's place in the budget by when it really goes.
fn wait_turn(contract: bool) -> Result<(), MarketError> {
    let slow = SLOW_UNTIL.lock().unwrap_or_else(|e| e.into_inner()).is_some_and(|t| Instant::now() < t);
    let gap = if slow { SLOW_GAP } else { MIN_GAP };
    let mut last = LAST_CALL.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(at) = *last {
        let since = at.elapsed();
        if since < gap {
            std::thread::sleep(gap - since);
        }
    }
    let deadline = *NOT_BEFORE.lock().unwrap_or_else(|e| e.into_inner());
    match deadline_wait(deadline, Instant::now()) {
        Err(t) => return Err(MarketError::Deferred(unix_ms(t))),
        Ok(w) if !w.is_zero() => std::thread::sleep(w),
        Ok(_) => {}
    }
    if contract {
        // The slot taken in contract_turn keeps the queue's order; this keeps the count exact:
        // no more than CONTRACTS_PER_MINUTE sent in any minute, by when each went.
        let mut sent = CONTRACTS_SENT.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        while sent.front().is_some_and(|t| now.saturating_duration_since(*t) >= CONTRACT_SENT_WINDOW) {
            sent.pop_front();
        }
        let wait = window_wait(&sent, CONTRACTS_PER_MINUTE, CONTRACT_SENT_WINDOW, now);
        if !wait.is_zero() {
            std::thread::sleep(wait);
        }
        sent.push_back(Instant::now());
    }
    *last = Some(Instant::now());
    Ok(())
}

/// At most this many changes (orders, auctions, +rep) in any minute: a page gone wrong can't
/// rewrite every listing at once. Above it, a change waits for its turn rather than failing; at
/// `MIN_GAP` apart a plan of 100 changes stays under it and finishes within the minute.
const WRITES_PER_MINUTE: usize = 120;
const WRITE_WINDOW: Duration = Duration::from_secs(60);
/// When the changes of the last minute went out, oldest first.
static WRITES: Mutex<std::collections::VecDeque<Instant>> = Mutex::new(std::collections::VecDeque::new());

/// How long a change at `now` waits, the recent changes having gone out at `sent` (oldest first;
/// it may still hold some older than a minute, which don't count).
fn write_wait(sent: &std::collections::VecDeque<Instant>, now: Instant) -> Duration {
    window_wait(sent, WRITES_PER_MINUTE, WRITE_WINDOW, now)
}

/// How long a request at `now` waits so that no `window` holds more than `cap` of them, the others
/// going (or due to go) at `sent`, oldest first.
fn window_wait(sent: &std::collections::VecDeque<Instant>, cap: usize, window: Duration, now: Instant) -> Duration {
    if sent.len() < cap {
        return Duration::ZERO;
    }
    // The one that has to leave the window first: `len - (cap - 1)` from the front.
    let oldest = sent[sent.len() - cap];
    (oldest + window).saturating_duration_since(now)
}

/// warframe.market's limit for contracts (riven auctions), from its terms of service
/// (warframe.market/tos, API): "Requests may not be made at a rate faster than 3 per second for
/// listings or 10 per minute for contracts." Its developer docs (docs.warframe.market, Rules)
/// expect contract search endpoints "to be limited to roughly 10 to 20 requests per minute"; the
/// lower figure is the one kept. Every request whose path has `/auctions` counts: searches (a
/// riven's price check, comparing, a riven alert, Search on Rivens), your own auctions, and
/// putting one up, changing or closing it.
const CONTRACTS_PER_MINUTE: usize = 10;
/// A contract request's slot is counted from when it's due to go; the general gap (`SLOW_GAP` at
/// most) can hold it a little longer, so the window is that much longer than a minute.
const CONTRACT_WINDOW: Duration = Duration::from_millis(61_500);

/// The contract requests sent, by when each went: the count wait_turn holds to, a minute exactly.
static CONTRACTS_SENT: Mutex<std::collections::VecDeque<Instant>> = Mutex::new(std::collections::VecDeque::new());
const CONTRACT_SENT_WINDOW: Duration = Duration::from_secs(60);

/// Whether a request is a contract request, by its path.
fn is_contract(url: &str) -> bool {
    path_of(url).contains("/auctions")
}

/// The contract requests of the last minute, by when each went or is due to go, oldest first. A
/// request takes its slot when it asks, so the ones after it queue behind it, in order.
static CONTRACTS: Mutex<std::collections::VecDeque<Instant>> = Mutex::new(std::collections::VecDeque::new());

/// Takes the next contract slot at `now`: how long to wait for it. Slots a minute past drop out.
fn contract_slot(sent: &mut std::collections::VecDeque<Instant>, now: Instant) -> Duration {
    while sent.front().is_some_and(|t| now.saturating_duration_since(*t) >= CONTRACT_WINDOW) {
        sent.pop_front();
    }
    let wait = window_wait(sent, CONTRACTS_PER_MINUTE, CONTRACT_WINDOW, now);
    sent.push_back(now + wait);
    wait
}

/// Told when a contract request has to wait for the budget, with when it will go (unix ms), so
/// the page can say so on the control that asked. Set once at startup (lib.rs).
static CONTRACT_WAIT: Mutex<Option<Box<dyn Fn(u64) + Send>>> = Mutex::new(None);

pub fn on_contract_wait(f: impl Fn(u64) + Send + 'static) {
    *CONTRACT_WAIT.lock().unwrap_or_else(|e| e.into_inner()) = Some(Box::new(f));
}

/// A time to come as unix milliseconds, for the page.
fn unix_ms(at: Instant) -> u64 {
    let wall = std::time::SystemTime::now() + at.saturating_duration_since(Instant::now());
    wall.duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// A contract request waits for its slot in the budget; nothing is dropped.
fn contract_turn() {
    let wait = contract_slot(&mut CONTRACTS.lock().unwrap_or_else(|e| e.into_inner()), Instant::now());
    if wait.is_zero() {
        return;
    }
    log::info!(target: "myorbiter::market", "{CONTRACTS_PER_MINUTE} contract requests this minute: waiting {} s", wait.as_secs());
    if let Some(tell) = CONTRACT_WAIT.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
        tell(unix_ms(Instant::now() + wait));
    }
    std::thread::sleep(wait);
}

/// Waits for a change's turn under the cap, then counts it.
fn write_turn() {
    let mut sent = WRITES.lock().unwrap_or_else(|e| e.into_inner());
    let wait = write_wait(&sent, Instant::now());
    if !wait.is_zero() {
        log::info!(target: "myorbiter::market", "{WRITES_PER_MINUTE} changes this minute: waiting {} s", wait.as_secs());
        std::thread::sleep(wait);
    }
    let now = Instant::now();
    while sent.front().is_some_and(|t| now.saturating_duration_since(*t) >= WRITE_WINDOW) {
        sent.pop_front();
    }
    sent.push_back(now);
}

/// warframe.market asked to slow down: every call goes out further apart for a while.
fn slow_down() {
    *SLOW_UNTIL.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now() + SLOW_FOR);
}

/// The time before which no request goes to warframe.market, after it answered "too many
/// requests" (429): now plus its Retry-After, in full. One deadline for every request (reads,
/// changes, contracts); it only ever moves later. Monotonic, so a clock change doesn't move it.
static NOT_BEFORE: Mutex<Option<Instant>> = Mutex::new(None);
/// A 429 that doesn't say how long (no Retry-After, or one that isn't a number of seconds).
const DEFAULT_RETRY_AFTER: Duration = Duration::from_secs(60);
/// The longest Retry-After taken as given.
const MAX_RETRY_AFTER: Duration = Duration::from_secs(86_400);
/// How long a request waits for that deadline. A read or change that would wait longer isn't
/// sent: it comes back deferred, with the time, for the page to show ("warframe.market asked us
/// to wait until 14:05"); the page's own timers ask again later.
const MAX_WAIT: Duration = Duration::from_secs(10);

/// The deadline after a 429 at `now` that asked for `retry_after` (None: it didn't say). A later
/// deadline already set stays.
fn hold_off(current: Option<Instant>, now: Instant, retry_after: Option<Duration>) -> Instant {
    // A day at most: an absurd Retry-After can't overflow the clock (or stop MyOrbiter for good).
    let wait = retry_after.unwrap_or(DEFAULT_RETRY_AFTER).min(MAX_RETRY_AFTER);
    let until = now.checked_add(wait).unwrap_or(now);
    current.map_or(until, |t| t.max(until))
}

/// What a request at `now` does under the deadline: go after waiting this long, or not go at
/// all before the deadline (Err) when that's further off than `MAX_WAIT`.
fn deadline_wait(not_before: Option<Instant>, now: Instant) -> Result<Duration, Instant> {
    match not_before {
        Some(t) if t.saturating_duration_since(now) > MAX_WAIT => Err(t),
        Some(t) => Ok(t.saturating_duration_since(now)),
        None => Ok(Duration::ZERO),
    }
}

/// Retry-After as a number of seconds; warframe.market's (Cloudflare's) is one. Anything else
/// (an HTTP date) counts as not said.
fn retry_after_secs(v: Option<&str>) -> Option<Duration> {
    v.and_then(|v| v.trim().parse::<u64>().ok()).map(Duration::from_secs)
}

/// Waits for the deadline, if there is one and it's near; deferred if it's far.
fn deadline_turn() -> Result<(), MarketError> {
    loop {
        let wait = deadline_wait(*NOT_BEFORE.lock().unwrap_or_else(|e| e.into_inner()), Instant::now()).map_err(|t| MarketError::Deferred(unix_ms(t)))?;
        if wait.is_zero() {
            return Ok(());
        }
        // Looked at again after the wait: another request's 429 may have moved it meanwhile.
        std::thread::sleep(wait);
    }
}

/// A 403 is a sign-out when it says nothing, or when warframe.market's error codes name the
/// sign-in (`app.auth…`, a token, unauthorized). One naming anything else (an order that isn't
/// yours, a limit), or a page that isn't JSON (a block page), is that one change refused.
fn forbidden_means_signed_out(body: &str) -> bool {
    if body.trim().is_empty() {
        return true;
    }
    let Ok(v) = serde_json::from_str::<Value>(body) else { return false };
    fn codes(v: &Value, out: &mut Vec<String>) {
        match v {
            Value::String(s) => out.push(s.to_ascii_lowercase()),
            Value::Array(a) => a.iter().for_each(|x| codes(x, out)),
            Value::Object(o) => o.values().for_each(|x| codes(x, out)),
            _ => {}
        }
    }
    let mut found = Vec::new();
    codes(&v["error"], &mut found);
    found.iter().any(|c| c.starts_with("app.auth") || c.contains("token") || c.contains("unauthorized") || c.contains("jwt"))
}

/// Notes a "too many requests" reply: no request goes before its Retry-After is over, and calls
/// go out further apart for a while after. The request itself is deferred to that time.
fn rate_limited(resp: &ureq::Response) -> MarketError {
    let hint = retry_after_secs(resp.header("Retry-After"));
    let until = {
        let mut nb = NOT_BEFORE.lock().unwrap_or_else(|e| e.into_inner());
        let until = hold_off(*nb, Instant::now(), hint);
        *nb = Some(until);
        until
    };
    slow_down();
    log::warn!(target: "myorbiter::market", "warframe.market asked to wait {} s", until.saturating_duration_since(Instant::now()).as_secs());
    MarketError::Deferred(unix_ms(until))
}

/// A read: sent once the deadline allows (deferred when it's far off), and when warframe.market
/// turns it away for going too fast, tried again only after the full wait it asked for, and only
/// while that wait is short (`MAX_WAIT`), at most twice. Never sooner: a read that can't wait is
/// deferred. A change never goes through here: it's sent once (it may have gone through).
fn with_retries<T>(mut once: impl FnMut() -> Result<T, MarketError>) -> Result<T, MarketError> {
    let mut tries = 0u64;
    loop {
        deadline_turn()?;
        match once() {
            Err(MarketError::Deferred(_)) if tries < 2 && deadline_wait(*NOT_BEFORE.lock().unwrap_or_else(|e| e.into_inner()), Instant::now()).is_ok() => {
                tries += 1;
            }
            other => return other,
        }
    }
}

/// A request's path: "/v2/order/abc", without the host.
fn path_of(url: &str) -> &str {
    url.split_once("warframe.market").map_or(url, |(_, rest)| rest)
}

/// A request's path for the log, without the player a per-player route names:
/// "/v1/profile/[player]/review", "/v2/user/[player]" ("/v1/profile/auctions" is your own, and
/// stays).
fn log_path(url: &str) -> String {
    let path = path_of(url);
    for (route, last) in [("/profile/", false), ("/user/", true)] {
        let Some(at) = path.find(route) else { continue };
        let from = at + route.len();
        let end = path[from..].find(['/', '?']).map_or(path.len(), |e| from + e);
        if from < end && (last || path[end..].starts_with('/')) {
            return format!("{}[player]{}", &path[..from], &path[end..]);
        }
    }
    path.to_string()
}

/// A request that got no answer, as an error: ureq's text without the address, which ureq writes
/// first. The address of a per-player route holds the player's name (`/v2/user/<name>`,
/// `/v1/profile/<name>/review`), and this text reaches the log and the page.
fn unreachable(e: &ureq::Error) -> MarketError {
    let text = e.to_string();
    let text = match e {
        ureq::Error::Transport(t) => t.url().and_then(|u| text.strip_prefix(&format!("{u}: "))).unwrap_or(&text).to_string(),
        // Not reached from `send_once`, which answers every status before; its text names the
        // address too.
        ureq::Error::Status(code, _) => format!("status code {code}"),
    };
    MarketError::Unreachable(text)
}

/// A reply's body as JSON. Read whole first: failing to read it (a connection reset or cut off on
/// the way) is "unreachable"; a whole body that isn't JSON is "unexpected". ureq's own
/// `into_json` reports both as invalid data, so it can't tell them apart (and reads with no limit).
/// A body larger than `MAX_BODY` is unexpected too: the copy on disk is used where there is one.
fn json_body(body: impl std::io::Read) -> Result<Value, MarketError> {
    // Bytes, not text: a whole body that isn't UTF-8 is an unexpected reply, not the network.
    let bytes = crate::read_body(body).map_err(|e| match e.kind() {
        std::io::ErrorKind::FileTooLarge => MarketError::Unexpected(e.to_string()),
        _ => MarketError::Unreachable(e.to_string()),
    })?;
    serde_json::from_slice(&bytes).map_err(|e| MarketError::Unexpected(e.to_string()))
}

/// A plain read with no sign-in (the item list, riven names), with the same care for rate limits.
fn get_json(url: &str, timeout: u64) -> Result<Value, MarketError> {
    let result = get_json_once(url, timeout);
    if let Err(e) = &result {
        log::warn!(target: "myorbiter::market", "GET {}: {e}", log_path(url));
    }
    result
}

fn get_json_once(url: &str, timeout: u64) -> Result<Value, MarketError> {
    with_retries(|| {
        wait_turn(is_contract(url))?;
        match request("GET", url).set("Language", "en").timeout(Duration::from_secs(timeout)).call() {
            Ok(r) => json_body(r.into_reader()),
            Err(ureq::Error::Status(429, resp)) => Err(rate_limited(&resp)),
            Err(e) => Err(MarketError::Unreachable(e.to_string())),
        }
    })
}

// ------------------------------------------------------------------ token storage

/// Keyring first; where it can't store the token (no Secret Service running, or a write refused),
/// a file only this user can read, which is then read before the keyring.
pub struct TokenStore {
    fallback: PathBuf,
    /// Where the token was last found or kept, so showing it needn't ask the keyring again.
    backing: Mutex<&'static str>,
    keyring: Keyring,
}

/// Which keyring the store asks. Tests must never touch your real keyring entries: they ask none,
/// or a stand-in.
enum Keyring {
    System,
    #[cfg(test)]
    Off,
    #[cfg(test)]
    StandIn(std::sync::Arc<tests::StandIn>),
}

impl TokenStore {
    pub fn new(config_dir: &Path) -> Self {
        Self { fallback: config_dir.join(TOKEN_FILE), backing: Mutex::new("file"), keyring: Keyring::System }
    }

    fn entry(&self) -> Option<keyring::Entry> {
        self.entry_for(KEYRING_SERVICE)
    }

    fn entry_for(&self, service: &str) -> Option<keyring::Entry> {
        match &self.keyring {
            Keyring::System => keyring::Entry::new(service, KEYRING_USER).ok(),
            #[cfg(test)]
            Keyring::Off => None,
            #[cfg(test)]
            Keyring::StandIn(k) => Some(k.entry(service)),
        }
    }

    fn set_backing(&self, b: &'static str) {
        *self.backing.lock().unwrap_or_else(|e| e.into_inner()) = b;
    }

    /// The token, and whether the answer is settled: false when the keyring couldn't be asked
    /// (its service not up yet at login, or the unlock prompt dismissed) and there's no file
    /// either, so it's worth asking again later rather than taking you for signed out.
    ///
    /// The file comes first. It is there only while the keyring refused the last write (`save`
    /// removes it once the keyring takes one), so it holds the newer token, and an entry left in
    /// the keyring is the older one.
    pub fn load_checked(&self) -> (Option<String>, bool) {
        let t = std::fs::read_to_string(&self.fallback).ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        if t.is_some() {
            self.set_backing("file");
            return (t, true);
        }
        if let Some(e) = self.entry() {
            match e.get_password() {
                Ok(t) => {
                    self.set_backing("keyring");
                    return (Some(t), true);
                }
                Err(keyring::Error::NoEntry) => {}
                // Not read: where the sign-in in use is kept stays as it was (`clear` goes by it).
                Err(_) => return (None, false),
            }
        }
        self.set_backing("file");
        (None, true)
    }

    /// Returns where it was kept: "keyring" or "file".
    pub fn save(&self, token: &str) -> Result<&'static str, String> {
        if let Some(e) = self.entry() {
            if e.set_password(token).is_ok() {
                // The file goes, or it would outrank the token just kept (`load_checked`). One that
                // can't be removed is given this token instead; failing that, the save fails.
                match std::fs::remove_file(&self.fallback) {
                    Ok(()) => {}
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(why) => {
                        if let Err(w) = crate::write_atomic(&self.fallback, token.as_bytes(), true) {
                            // The next start reads the older file first: the keyring's copy of this
                            // one goes too, so it is kept nowhere, as the words say.
                            if let Err(d) = e.delete_credential() {
                                log::warn!(target: "myorbiter::market", "the keyring's copy of a sign-in that couldn't be kept wasn't removed: {d}");
                            }
                            return Err(format!("{TOKEN_FILE} in MyOrbiter's config folder holds an older sign-in and couldn't be removed ({why}) or replaced ({w}), so the next start would use that older one. Delete that file by hand with MyOrbiter closed, then sign in again."));
                        }
                        self.set_backing("file");
                        return Ok("file");
                    }
                }
                self.set_backing("keyring");
                return Ok("keyring");
            }
        }
        // The keyring refused the write, or there is none: an entry it holds is older than this
        // token, which the file now outranks at the next start (`load_checked`).
        // Created 0600 and renamed into place: never readable by others, never half written.
        crate::write_atomic(&self.fallback, token.as_bytes(), true).map_err(|e| e.to_string())?;
        self.set_backing("file");
        Ok("file")
    }

    /// Forgets the sign-in: the keyring's entry, then the file, then the entry kept under the name
    /// before the rename. Ok only when none is left; otherwise the words the page shows, what kept
    /// it and what to do, with nothing more removed. Only `OLD_NAME_KEPT`, `NO_KEYRING_ANSWERED`
    /// and `KEYRING_REFUSED` come after the sign-in in use is gone. The old folders aren't
    /// touched: they are only read (datamove.rs).
    pub fn clear(&self) -> Result<(), &'static str> {
        // Whether a keyring answered: where none does, the old name's entry can't be asked either.
        let mut answered = false;
        // Signed out from the file with the keyring's entry not removed: the words for what an
        // entry kept there before would do, if there is one.
        let mut unasked = None;
        if let Some(e) = self.entry() {
            match e.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => answered = true,
                // No keyring answering, and the sign-in in use wasn't kept in one (the file held
                // it): the sign-out goes on, and says that an entry kept there before, if there is
                // one, stays (`NO_KEYRING_ANSWERED`). Without this a player with no keyring could
                // never sign out.
                Err(keyring::Error::PlatformFailure(why)) if self.backing() != "keyring" => {
                    log::info!(target: "myorbiter::market", "sign-out: no keyring answered ({why}); the sign-in was in the file");
                    unasked = Some(NO_KEYRING_ANSWERED);
                }
                // A keyring that answers but won't let go (locked, or no collection to look in),
                // while the sign-in in use is the file's: the same, in its own words. Without this
                // such a keyring would keep every sign-out from happening.
                Err(why) if self.backing() != "keyring" => {
                    log::info!(target: "myorbiter::market", "sign-out: the keyring refused ({why}); the sign-in was in the file");
                    unasked = Some(KEYRING_REFUSED);
                }
                // A keyring that held the sign-in in use and refused (locked, an unlock prompt
                // dismissed) or no longer answers: the entry may still be there.
                Err(why) => {
                    log::warn!(target: "myorbiter::market", "sign-out: the keyring's entry couldn't be removed: {why}");
                    return Err(KEPT_IN_KEYRING);
                }
            }
        }
        match std::fs::remove_file(&self.fallback) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(why) => {
                log::warn!(target: "myorbiter::market", "sign-out: {TOKEN_FILE} couldn't be removed: {why}");
                return Err(KEPT_IN_FILE);
            }
        }
        self.set_backing("file");
        // Not read since the rename, but a sign-in all the same: a sign-out takes it too.
        if let Some(e) = self.entry_for(crate::datamove::OLD_ID) {
            match e.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => {}
                Err(keyring::Error::PlatformFailure(_)) if !answered => {}
                // `KEYRING_REFUSED` names this entry too.
                Err(why) if unasked == Some(KEYRING_REFUSED) => {
                    log::info!(target: "myorbiter::market", "sign-out: the keyring refused the entry under the old name too: {why}");
                }
                Err(why) => {
                    log::warn!(target: "myorbiter::market", "sign-out: the keyring's entry under the old name couldn't be removed: {why}");
                    return Err(OLD_NAME_KEPT);
                }
            }
        }
        match unasked {
            Some(words) => Err(words),
            None => Ok(()),
        }
    }

    pub fn backing(&self) -> &'static str {
        *self.backing.lock().unwrap_or_else(|e| e.into_inner())
    }
}

// ------------------------------------------------------------------ requests

#[derive(Debug, Serialize)]
#[serde(tag = "kind", content = "detail", rename_all = "snake_case")]
pub enum MarketError {
    NotLinked,
    Unauthorized,
    Rejected(String),
    Unreachable(String),
    /// warframe.market answered, but not in a shape MyOrbiter can read (a changed API, a block page
    /// served as 200): not the same as the site being down. Like every variant here it reaches
    /// the page as text (`blocking` in lib.rs). No decision depends on Unreachable or Unexpected;
    /// the next start's notice of a Sold cut off picks its wording by their words.
    Unexpected(String),
    /// Signed in, but the token couldn't be kept (no keyring and the config folder not writable).
    Storage(String),
    /// Not sent: warframe.market asked to wait (a 429's Retry-After) until this time, unix ms. The
    /// page shows it as the clock does (core/marketWait.ts reads these words).
    Deferred(u64),
}

impl std::fmt::Display for MarketError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            MarketError::NotLinked => write!(f, "Not signed in to warframe.market"),
            MarketError::Unauthorized => write!(f, "warframe.market refused the sign-in; sign in again"),
            MarketError::Rejected(d) => write!(f, "warframe.market rejected the request: {d}"),
            MarketError::Unreachable(d) => write!(f, "warframe.market is unreachable: {d}"),
            MarketError::Unexpected(d) => write!(f, "warframe.market answered with something MyOrbiter couldn't read: {d}"),
            MarketError::Storage(d) => write!(f, "couldn't keep the warframe.market sign-in: {d}"),
            MarketError::Deferred(at) => write!(f, "warframe.market asked us to wait until {at}"),
        }
    }
}

pub struct Client {
    pub store: TokenStore,
    token: Mutex<Option<String>>,
    /// The keyring is read on first use, not at startup: it is a D-Bus call that can wait for
    /// you to unlock the wallet, and startup runs on the main thread. Until it gives a settled
    /// answer, it's asked again at most once a minute.
    loaded: Mutex<Option<(bool, Instant)>>,
    /// Signed out in this session: a later load never fills the slot again.
    signed_out: std::sync::atomic::AtomicBool,
}

impl Client {
    pub fn new(store: TokenStore) -> Self {
        Self { store, token: Mutex::new(None), loaded: Mutex::new(None), signed_out: Default::default() }
    }

    /// The token slot, loaded from the store the first time.
    fn slot(&self) -> MutexGuard<'_, Option<String>> {
        {
            let mut loaded = self.loaded.lock().unwrap_or_else(|e| e.into_inner());
            let due = match *loaded {
                None => true,
                Some((settled, at)) => !settled && at.elapsed() >= Duration::from_secs(60),
            };
            if due {
                let (t, settled) = self.store.load_checked();
                let mut slot = self.token.lock().unwrap_or_else(|e| e.into_inner());
                // A token you signed in with meanwhile stays, and so does a sign-out.
                if slot.is_none() && !self.signed_out.load(std::sync::atomic::Ordering::SeqCst) {
                    *slot = t;
                }
                *loaded = Some((settled, Instant::now()));
            }
        }
        self.token.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn linked(&self) -> bool {
        self.slot().is_some()
    }

    /// The token, for the status connection (see `presence`), which signs in with the same one.
    pub fn token(&self) -> Option<String> {
        self.current()
    }

    fn current(&self) -> Option<String> {
        self.slot().clone()
    }

    /// One call with the current token if `auth`. A renewed token in the reply replaces the one
    /// used, unless you signed out (or in again) while the call was out.
    fn call(&self, method: &str, url: &str, body: Option<&Value>, auth: bool) -> Result<Value, MarketError> {
        self.call_on(method, url, body, auth, None)
    }

    /// `call` for a change asked on a platform (`on`: every change to an order, as the page names it);
    /// None: the platform in use when the change is asked (`send`).
    fn call_on(&self, method: &str, url: &str, body: Option<&Value>, auth: bool, on: Option<&'static str>) -> Result<Value, MarketError> {
        let token = if auth { Some(self.current().ok_or(MarketError::NotLinked)?) } else { None };
        let (value, renewed) = self.send(method, url, body, token.as_deref(), on)?;
        if let (Some(used), Some(renewed)) = (token, renewed) {
            self.renew(&used, renewed);
        }
        Ok(value)
    }

    /// Takes a renewed token, if the one it renews is still the one in use.
    fn renew(&self, used: &str, renewed: String) {
        let mut slot = self.slot();
        if slot.as_deref() == Some(used) && renewed != used {
            // Kept before it replaces the old one, under the lock: a sign-out waits for it and
            // then clears both.
            if self.store.save(&renewed).is_ok() {
                *slot = Some(renewed);
            }
        }
    }

    /// One request; `token` signs it. Returns the reply and any renewed token it carried. A read
    /// warframe.market turns away for going too fast is tried again after the wait it asked for
    /// (with_retries); a change isn't: it may have gone through.
    fn send(&self, method: &str, url: &str, body: Option<&Value>, token: Option<&str>, asked_on: Option<&'static str>) -> Result<(Value, Option<String>), MarketError> {
        let contract = is_contract(url);
        let result = if method == "GET" {
            with_retries(|| {
                if contract {
                    contract_turn();
                }
                self.send_once(method, url, body, token, None)
            })
        } else {
            // A change names the platform it was asked on (given, or read now, before it waits): switching
            // platform while it waits for its turn doesn't move it to the other platform's market.
            let on = asked_on.unwrap_or_else(platform);
            // A change waits for warframe.market's deadline like a read (or isn't sent, deferred),
            // but is sent once: turned away, it isn't tried again on its own.
            write_turn();
            if contract {
                contract_turn();
            }
            deadline_turn().and_then(|()| self.send_once(method, url, body, token, Some(on)))
        };
        // The log: every change, and every request that failed (method and path, never the sign-in).
        match &result {
            Ok(_) if method != "GET" => log::info!(target: "myorbiter::market", "{method} {}: ok", log_path(url)),
            Ok(_) => {}
            Err(e) => log::warn!(target: "myorbiter::market", "{method} {}: {e}", log_path(url)),
        }
        result
    }

    /// `on`: the platform a change was asked on. A read (None) names the one in use when it goes:
    /// one asked before a switch then brings back the new platform's answers, not the old one's
    /// prices into books the switch just emptied.
    fn send_once(&self, method: &str, url: &str, body: Option<&Value>, token: Option<&str>, on: Option<&'static str>) -> Result<(Value, Option<String>), MarketError> {
        wait_turn(is_contract(url))?;
        let mut req = request(method, url)
            .set("Accept", "application/json")
            .set("Language", "en")
            .set("Platform", on.unwrap_or_else(platform))
            // Warframe trades across platforms (both players with cross-play on), and the site
            // only shows other platforms' orders and sales when asked. Who can trade with whom is
            // sorted out per seller (market.ts, canTrade).
            .set("Crossplay", "true")
            .timeout(Duration::from_secs(20));
        if let Some(t) = &token {
            let scheme = if url.contains("/v1/") { "JWT" } else { "Bearer" };
            req = req.set("Authorization", &format!("{scheme} {t}"));
        }
        // Tests answer here, on the thread that set a stand-in, instead of warframe.market.
        #[cfg(test)]
        if let Some(answer) = tests::stand_in_send(&req) {
            return answer;
        }
        let result = match body {
            Some(b) => req.send_json(b.clone()),
            None => req.call(),
        };
        match result {
            Ok(resp) => {
                let renewed = token.and(resp.header("Authorization")).and_then(token_from_header);
                let text = resp.into_string().map_err(|e| MarketError::Unreachable(e.to_string()))?;
                if text.trim().is_empty() {
                    return Ok((Value::Null, renewed));
                }
                let value = serde_json::from_str(&text).map_err(|e| MarketError::Unexpected(e.to_string()))?;
                Ok((value, renewed))
            }
            Err(ureq::Error::Status(401, _)) => Err(MarketError::Unauthorized),
            // A 403 is a sign-out only when it says so; otherwise one change was refused, and the
            // account stays signed in.
            Err(ureq::Error::Status(403, resp)) => {
                let detail = resp.into_string().unwrap_or_default();
                if forbidden_means_signed_out(&detail) {
                    Err(MarketError::Unauthorized)
                } else {
                    Err(MarketError::Rejected(format!("403 {}", detail.chars().take(300).collect::<String>())))
                }
            }
            Err(ureq::Error::Status(429, resp)) => Err(rate_limited(&resp)),
            Err(ureq::Error::Status(code, resp)) => {
                let detail = resp.into_string().unwrap_or_default();
                Err(MarketError::Rejected(format!("{code} {}", detail.chars().take(300).collect::<String>())))
            }
            Err(e) => Err(unreachable(&e)),
        }
    }

    // -------------------------------------------------------------- account

    /// v1 is the route that still hands tokens to third-party apps; the token works on v2.
    pub fn sign_in(&self, email: &str, password: &str) -> Result<Profile, MarketError> {
        deadline_turn()?;
        wait_turn(false)?;
        let resp = request("POST", &format!("{V1}/auth/signin"))
            .set("Authorization", "JWT")
            .set("Content-Type", "application/json")
            .timeout(Duration::from_secs(20))
            .send_json(serde_json::json!({ "email": email, "password": password, "auth_type": "header" }));
        let resp = match resp {
            Ok(r) => r,
            Err(ureq::Error::Status(400 | 401 | 403, _)) => return Err(MarketError::Rejected("wrong email or password".into())),
            Err(ureq::Error::Status(429, resp)) => return Err(rate_limited(&resp)),
            Err(ureq::Error::Status(code, _)) => return Err(MarketError::Rejected(format!("sign-in returned {code}; paste a token instead"))),
            Err(e) => return Err(MarketError::Unreachable(e.to_string())),
        };
        let token = resp
            .header("Authorization")
            .and_then(token_from_header)
            .ok_or_else(|| MarketError::Rejected("no token in the reply; paste a token instead".into()))?;
        self.use_token(&token)
    }

    /// Checks a token against `/v2/me` before keeping it; one with a character no token has isn't
    /// asked about. Until it passes, every other request goes on with the token you had.
    pub fn use_token(&self, token: &str) -> Result<Profile, MarketError> {
        let token = token.trim().trim_start_matches("JWT ").trim_start_matches("Bearer ").trim().to_string();
        if token.is_empty() {
            return Err(MarketError::Rejected("empty token".into()));
        }
        // Fixed words that never repeat it: a header that can't be sent is quoted whole in ureq's
        // error, which reaches the page and the log. A JWT holds only these characters.
        if !token.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-')) {
            return Err(MarketError::Rejected("that token holds a character no sign-in token has; copy the whole token again".into()));
        }
        let (v, renewed) = self.send("GET", &format!("{V2}/me"), None, Some(&token), None)?;
        let profile = profile_of(v)?;
        self.keep(renewed.unwrap_or(token))?;
        Ok(profile)
    }

    /// Keeps a checked token and signs in with it: kept first, under the lock, so a save that fails
    /// leaves the sign-in there was.
    fn keep(&self, token: String) -> Result<(), MarketError> {
        let mut slot = self.slot();
        self.store.save(&token).map_err(MarketError::Storage)?;
        *slot = Some(token);
        Ok(())
    }

    /// Signs out, or says why not (`TokenStore::clear`): then the sign-in is still where the next
    /// start finds it, and this one stays signed in with it too. An entry left under the old name,
    /// a keyring that didn't answer, or one that wouldn't let go while the sign-in was in the file,
    /// is said after signing out: the sign-in in use is gone.
    pub fn sign_out(&self) -> Result<(), String> {
        // Under the lock throughout, so a request still out can't put it back.
        let mut slot = self.slot();
        match self.store.clear() {
            Err(words) if ![OLD_NAME_KEPT, NO_KEYRING_ANSWERED, KEYRING_REFUSED].contains(&words) => Err(words.to_string()),
            out => {
                *slot = None;
                // An entry a keyring kept before isn't loaded into this session when that keyring
                // comes up later (`slot`): only the next start reads it, as the words say.
                self.signed_out.store(true, std::sync::atomic::Ordering::SeqCst);
                out.map_err(str::to_string)
            }
        }
    }

    pub fn me(&self) -> Result<Profile, MarketError> {
        profile_of(self.call("GET", &format!("{V2}/me"), None, true)?)
    }

    // -------------------------------------------------------------- orders

    pub fn my_orders(&self) -> Result<Vec<Order>, MarketError> {
        let v = self.call("GET", &format!("{V2}/orders/my"), None, true)?;
        order_rows(&v, "your orders")
    }

    /// Every visible order on an item, both sides, with each seller's status.
    pub fn order_book(&self, slug: &str) -> Result<Vec<BookOrder>, MarketError> {
        if slug.is_empty() || !slug.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') {
            return Err(MarketError::Rejected("bad item".into()));
        }
        let v = self.call("GET", &format!("{V2}/orders/item/{slug}"), None, false)?;
        order_rows(&v, "an order book")
    }

    /// A player's public warframe.market profile, by their in-game name (the market's names are
    /// the game's), or None when nobody on warframe.market has that name.
    pub fn user(&self, name: &str) -> Result<Option<MarketUser>, MarketError> {
        let slug = user_slug(name).ok_or_else(|| MarketError::Rejected("bad name".into()))?;
        match self.call("GET", &format!("{V2}/user/{slug}"), None, false) {
            Ok(v) => serde_json::from_value(v["data"].clone()).map(Some).map_err(|e| MarketError::Unexpected(e.to_string())),
            Err(MarketError::Rejected(e)) if e.starts_with("404") => Ok(None),
            Err(e) => Err(e),
        }
    }

    /// The review you've left a player, if any, as its type: 1 is +rep, -1 a report. Reputation on
    /// warframe.market is the count of positive reviews, one per reviewer. (The v1 profile API: v2
    /// has no reviews yet.)
    pub fn my_review_of(&self, name: &str) -> Result<Option<i64>, MarketError> {
        let slug = user_slug(name).ok_or_else(|| MarketError::Rejected("bad name".into()))?;
        let v = self.call("GET", &format!("{V1}/profile/{slug}/reviews/"), None, true)?;
        Ok(own_review_type(&v))
    }

    /// +rep: a positive review, with your text, on a player's warframe.market profile.
    pub fn give_rep(&self, name: &str, text: &str) -> Result<(), MarketError> {
        let slug = user_slug(name).ok_or_else(|| MarketError::Rejected("bad name".into()))?;
        let text = text.trim();
        if text.is_empty() || text.chars().count() > 300 {
            return Err(MarketError::Rejected("the message must be 1 to 300 characters".into()));
        }
        let body = serde_json::json!({ "text": text, "review_type": 1 });
        self.call("POST", &format!("{V1}/profile/{slug}/review"), Some(&body), true).map(|_| ())
    }

    /// The orders a player closed on warframe.market (marked sold or bought), newest first, as
    /// their public profile's statistics list them.
    pub fn closed_orders(&self, name: &str) -> Result<Vec<ClosedOrder>, MarketError> {
        let slug = user_slug(name).ok_or_else(|| MarketError::Rejected("bad name".into()))?;
        let v = self.call("GET", &format!("{V1}/profile/{slug}/statistics"), None, false)?;
        Ok(parse_closed_orders(&v))
    }

    // -------------------------------------------------------------- riven auctions (v1)

    /// Your auctions (rivens you're selling), open and closed, as warframe.market lists them.
    pub fn my_auctions(&self) -> Result<Value, MarketError> {
        let v = self.call("GET", &format!("{V1}/profile/auctions"), None, true)?;
        Ok(v["payload"]["auctions"].clone())
    }

    /// Puts a riven up for auction. `auction` is warframe.market's form: prices, minimum
    /// reputation, note, and the riven (`item`).
    pub fn create_auction(&self, auction: &Value) -> Result<Value, MarketError> {
        check_auction(auction)?;
        if auction["item"]["type"] != "riven" {
            return Err(MarketError::Rejected("only rivens".into()));
        }
        let v = self.call("POST", &format!("{V1}/auctions/create"), Some(auction), true)?;
        Ok(v["payload"]["auction"].clone())
    }

    /// Changes an auction's prices, minimum reputation or note.
    pub fn update_auction(&self, id: &str, change: &Value) -> Result<Value, MarketError> {
        check_id(id)?;
        check_auction(change)?;
        let v = self.call("PUT", &format!("{V1}/auctions/entry/{id}"), Some(change), true)?;
        Ok(v["payload"]["auction"].clone())
    }

    /// Takes an auction down (sold elsewhere, or you changed your mind).
    pub fn close_auction(&self, id: &str) -> Result<(), MarketError> {
        check_id(id)?;
        self.call("PUT", &format!("{V1}/auctions/entry/{id}/close"), Some(&serde_json::json!({})), true).map(|_| ())
    }

    /// An item's closed trades a day for the last 90 days, by rank and variant.
    pub fn item_history(&self, slug: &str) -> Result<Vec<PricePoint>, MarketError> {
        if slug.is_empty() || !slug.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') {
            return Err(MarketError::Rejected("bad item".into()));
        }
        let v = self.call("GET", &format!("{V1}/items/{slug}/statistics"), None, false)?;
        parse_history(&v)
    }

    /// Your chats on warframe.market's own messenger, with how many messages you haven't read.
    pub fn chats(&self) -> Result<Vec<ChatSummary>, MarketError> {
        let v = self.call("GET", &format!("{V1}/im/chats"), None, true)?;
        Ok(parse_chats(&v))
    }

    /// Lists an order. `on`, here and in the three changes below: the platform it was asked on.
    /// The page names it with the change, so a switch of platform on the way never moves it.
    pub fn create(&self, new: &NewOrder, on: &str) -> Result<Order, MarketError> {
        let on = asked_on(on)?;
        if !(1..=900_000).contains(&new.platinum) || !(1..=9_999).contains(&new.quantity) {
            return Err(MarketError::Rejected("price or quantity out of range".into()));
        }
        let kind = match new.kind.as_deref() {
            None | Some("sell") => "sell",
            Some("buy") => "buy",
            Some(_) => return Err(MarketError::Rejected("an order is to buy or to sell".into())),
        };
        let mut body = serde_json::json!({
            "itemId": new.item_id, "type": kind, "platinum": new.platinum,
            "quantity": new.quantity, "visible": new.visible,
        });
        if let Some(r) = new.rank {
            body["rank"] = r.into();
        }
        if let Some(s) = &new.subtype {
            body["subtype"] = s.clone().into();
        }
        let url = format!("{V2}/order");
        // Some items need fields others refuse, and warframe.market says which ones it wants:
        // bulk-tradable items (arcanes, Ayatan sculptures) how many go per trade, Ayatan
        // sculptures how many stars are socketed. Add what it asks for and try again; a
        // sculpture can ask for both at once, or one after the other.
        let mut tries = 0;
        let v = loop {
            match self.call_on("POST", &url, Some(&body), true, Some(on)) {
                Err(MarketError::Rejected(why)) if tries < 2 && fill_required(&mut body, &why) => tries += 1,
                other => break other?,
            }
        };
        let order = made_order(&v, new, kind)?;
        // What went up, beside the request line: the window logs why ("[ui-listing]" lines).
        log::info!(target: "myorbiter::market", "{}", created_line(&order.id, new, kind));
        Ok(order)
    }

    pub fn update(&self, id: &str, change: &OrderChange, on: &str) -> Result<(), MarketError> {
        let on = asked_on(on)?;
        valid_id(id)?;
        let mut body = serde_json::Map::new();
        if let Some(p) = change.platinum {
            if !(1..=900_000).contains(&p) {
                return Err(MarketError::Rejected("price out of range".into()));
            }
            body.insert("platinum".into(), p.into());
        }
        if let Some(q) = change.quantity {
            if !(1..=9_999).contains(&q) {
                return Err(MarketError::Rejected("quantity out of range".into()));
            }
            body.insert("quantity".into(), q.into());
        }
        if let Some(v) = change.visible {
            body.insert("visible".into(), v.into());
        }
        self.call_on("PATCH", &format!("{V2}/order/{id}"), Some(&Value::Object(body)), true, Some(on))?;
        log::info!(target: "myorbiter::market", "{}", changed_line(id, change));
        Ok(())
    }

    /// Marks `quantity` of an order sold: warframe.market's own "Sold", which records the sale
    /// on your profile and lowers the order (or closes it when that was all of it).
    pub fn close(&self, id: &str, quantity: u32, on: &str) -> Result<(), MarketError> {
        let on = asked_on(on)?;
        valid_id(id)?;
        if !(1..=9_999).contains(&quantity) {
            return Err(MarketError::Rejected("quantity out of range".into()));
        }
        let body = serde_json::json!({ "quantity": quantity });
        self.call_on("POST", &format!("{V2}/order/{id}/close"), Some(&body), true, Some(on)).map(|_| ())
    }

    pub fn delete(&self, id: &str, on: &str) -> Result<(), MarketError> {
        let on = asked_on(on)?;
        valid_id(id)?;
        self.call_on("DELETE", &format!("{V2}/order/{id}"), None, true, Some(on)).map(|_| ())
    }
}

/// "order abc created: sell item 5dbe… rank 0, 2 at 7p, shown".
fn created_line(id: &str, new: &NewOrder, kind: &str) -> String {
    let rank = new.rank.map_or(String::new(), |r| format!(" rank {r}"));
    let subtype = new.subtype.as_deref().map_or(String::new(), |s| format!(" ({s})"));
    format!(
        "order {id} created: {kind} item {}{rank}{subtype}, {} at {}p, {}",
        new.item_id,
        new.quantity,
        new.platinum,
        if new.visible { "shown" } else { "hidden" }
    )
}

/// "order abc changed: quantity 3, shown".
fn changed_line(id: &str, change: &OrderChange) -> String {
    let mut parts = Vec::new();
    if let Some(p) = change.platinum {
        parts.push(format!("{p}p"));
    }
    if let Some(q) = change.quantity {
        parts.push(format!("quantity {q}"));
    }
    if let Some(v) = change.visible {
        parts.push(if v { "shown".to_string() } else { "hidden".to_string() });
    }
    format!("order {id} changed: {}", parts.join(", "))
}

/// The rows of an order list (`data`), read whole or not at all. A list with a row that doesn't
/// parse (a price with a fraction, a null quantity, no user) is an answer of another shape, and
/// so is one none of whose rows parse: taken as the rows that could be read, the player's own
/// listings would read as gone (an approval ended, a sale "not listed", a second listing
/// planned) and an order book short of a seller could move a price. The error counts rows and
/// quotes nothing from them. An empty list is a list; a reply with no list is `Unexpected` too.
fn order_rows<T: serde::de::DeserializeOwned>(reply: &Value, what: &str) -> Result<Vec<T>, MarketError> {
    let list = reply["data"].as_array().ok_or_else(|| MarketError::Unexpected(format!("no list of {what} in the reply")))?;
    let rows: Vec<T> = list.iter().filter_map(|row| T::deserialize(row).ok()).collect();
    if rows.is_empty() && !list.is_empty() {
        return Err(MarketError::Unexpected(format!("none of the {} rows of {what} could be read", list.len())));
    }
    if rows.len() < list.len() {
        return Err(MarketError::Unexpected(format!("{} of the {} rows of {what} couldn't be read", list.len() - rows.len(), list.len())));
    }
    Ok(rows)
}

/// The listing `create` made, from warframe.market's reply to it. The POST has gone through by
/// then: a reply that doesn't parse whole but names the listing's id is that listing, as it was
/// sent, not an error for a listing that exists. Without a usable id it is `Unexpected`.
fn made_order(reply: &Value, new: &NewOrder, kind: &str) -> Result<Order, MarketError> {
    let data = &reply["data"];
    match serde_json::from_value::<Order>(data.clone()) {
        Ok(order) => Ok(order),
        Err(e) => {
            let id = data["id"].as_str().filter(|id| id.len() <= 64 && valid_id(id).is_ok()).ok_or_else(|| MarketError::Unexpected(e.to_string()))?;
            log::warn!(target: "myorbiter::market", "order {id} created, but the reply couldn't be read whole: taken as sent");
            Ok(Order {
                id: id.to_string(),
                item_id: new.item_id.clone(),
                kind: kind.to_string(),
                platinum: new.platinum,
                quantity: new.quantity,
                rank: new.rank,
                subtype: new.subtype.clone(),
                visible: new.visible,
                updated_at: None,
                amber_stars: None,
                cyan_stars: None,
            })
        }
    }
}

fn profile_of(v: Value) -> Result<Profile, MarketError> {
    serde_json::from_value(v["data"].clone()).map_err(|e| MarketError::Unexpected(e.to_string()))
}

fn valid_id(id: &str) -> Result<(), MarketError> {
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return Err(MarketError::Rejected("bad order id".into()));
    }
    Ok(())
}

fn token_from_header(h: &str) -> Option<String> {
    let t = h.strip_prefix("JWT ").or_else(|| h.strip_prefix("Bearer ")).unwrap_or(h).trim();
    (!t.is_empty() && t != "JWT" && t != "Bearer").then(|| t.to_string())
}

// ------------------------------------------------------------------ shapes (v2)

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: String,
    #[serde(default)]
    pub ingame_name: Option<String>,
    #[serde(default)]
    pub slug: Option<String>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub platform: Option<String>,
    #[serde(default)]
    pub crossplay: Option<bool>,
    /// A patron's account (`subscription` on `/v2/me`, warframe.market's private profile): no
    /// 100-order limit. Absent: an ordinary account.
    #[serde(default)]
    pub subscription: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Order {
    pub id: String,
    pub item_id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub platinum: u32,
    #[serde(default = "one")]
    pub quantity: u32,
    #[serde(default)]
    pub rank: Option<u32>,
    #[serde(default)]
    pub subtype: Option<String>,
    #[serde(default)]
    pub visible: bool,
    #[serde(default)]
    pub updated_at: Option<String>,
    /// An Ayatan sculpture's stars put in; none on anything else.
    #[serde(default)]
    pub amber_stars: Option<u32>,
    #[serde(default)]
    pub cyan_stars: Option<u32>,
}

fn one() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookUser {
    pub id: String,
    #[serde(default)]
    pub ingame_name: Option<String>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub platform: Option<String>,
    #[serde(default)]
    pub crossplay: Option<bool>,
}

/// A player on warframe.market, as their public profile shows them.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MarketUser {
    pub ingame_name: String,
    pub slug: String,
    #[serde(default)]
    pub reputation: i64,
    #[serde(default)]
    pub status: Option<String>,
}

/// One closed order from a profile's statistics.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ClosedOrder {
    pub id: String,
    /// "sell" or "buy".
    pub kind: String,
    pub slug: String,
    pub name: String,
    pub rank: Option<u32>,
    pub quantity: u32,
    pub platinum: f64,
    pub closed_at: String,
}

fn parse_closed_orders(v: &Value) -> Vec<ClosedOrder> {
    let Some(list) = v["payload"]["closed_orders"].as_array() else { return Vec::new() };
    list.iter()
        .filter_map(|o| {
            let item = &o["item"];
            Some(ClosedOrder {
                id: o["id"].as_str()?.to_owned(),
                kind: o["order_type"].as_str().unwrap_or("sell").to_owned(),
                slug: item["url_name"].as_str()?.to_owned(),
                name: item["en"]["item_name"].as_str().unwrap_or_default().to_owned(),
                // A rank or quantity that doesn't fit, or a price that isn't one, is no sale: the
                // order is left out rather than imported as a wrong one.
                rank: match o["mod_rank"].as_u64() {
                    Some(r) => Some(u32::try_from(r).ok().filter(|r| *r <= 30)?),
                    None => None,
                },
                quantity: u32::try_from(o["quantity"].as_u64().unwrap_or(1)).ok().filter(|q| (1..=10_000).contains(q))?,
                platinum: o["platinum"].as_f64().filter(|p| p.is_finite() && *p > 0.0 && *p <= 10_000_000.0)?,
                closed_at: o["closed_date"].as_str().or_else(|| o["updated_at"].as_str())?.to_owned(),
            })
        })
        .collect()
}

/// A warframe.market id: 24 hex digits.
fn check_id(id: &str) -> Result<(), MarketError> {
    if id.len() == 24 && id.bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(())
    } else {
        Err(MarketError::Rejected("bad id".into()))
    }
}

/// An auction's prices make sense: a starting price, and a buyout (if any) no lower than it.
fn check_auction(a: &Value) -> Result<(), MarketError> {
    let start = a["starting_price"].as_u64().unwrap_or(0);
    let buyout = a["buyout_price"].as_u64();
    if !(1..=1_000_000).contains(&start) || buyout.is_some_and(|b| b < start || b > 1_000_000) {
        return Err(MarketError::Rejected("prices must be 1 to 1,000,000, the buyout no lower than the starting price".into()));
    }
    Ok(())
}

/// One day of an item's closed trades.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct PricePoint {
    /// The day, as warframe.market gives it (midnight UTC).
    pub at: String,
    pub median: f64,
    pub volume: u32,
    pub min: f64,
    pub max: f64,
    pub rank: Option<u32>,
    pub subtype: Option<String>,
}

/// An item's history from a statistics reply. A reply without it is an error, not "nothing sold":
/// the page would stamp the item as read with no price (a relic's prices) or draw an empty history.
fn parse_history(v: &Value) -> Result<Vec<PricePoint>, MarketError> {
    let Some(days) = v["payload"]["statistics_closed"]["90days"].as_array() else {
        return Err(MarketError::Unexpected("no price history in the reply".into()));
    };
    Ok(days
        .iter()
        .filter_map(|d| {
            Some(PricePoint {
                at: d["datetime"].as_str()?.to_owned(),
                median: d["median"].as_f64()?,
                volume: d["volume"].as_u64().unwrap_or(0) as u32,
                min: d["min_price"].as_f64().unwrap_or_default(),
                max: d["max_price"].as_f64().unwrap_or_default(),
                rank: d["mod_rank"].as_u64().map(|r| r as u32),
                subtype: d["subtype"].as_str().map(str::to_owned),
            })
        })
        .collect())
}

/// One chat on warframe.market's messenger.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChatSummary {
    pub id: String,
    /// Who it's with (the chat's name is their in-game name).
    pub with: String,
    pub unread: u32,
    pub last_update: String,
    /// The newest message's text as typed, when the reply carries it.
    pub last_message: Option<String>,
}

fn parse_chats(v: &Value) -> Vec<ChatSummary> {
    let Some(list) = v["payload"]["chats"].as_array() else { return Vec::new() };
    list.iter()
        .filter_map(|c| {
            let with = c["chat_name"].as_str().map(str::to_owned).or_else(|| c["chat_with"][0]["ingame_name"].as_str().map(str::to_owned))?;
            let last = c["messages"].as_array().and_then(|m| m.iter().max_by_key(|x| x["send_date"].as_str().unwrap_or_default().to_owned()));
            Some(ChatSummary {
                id: c["id"].as_str()?.to_owned(),
                with,
                unread: c["unread_count"].as_u64().unwrap_or(0) as u32,
                last_update: c["last_update"].as_str().unwrap_or_default().to_owned(),
                // The text as typed (`raw_message`), never the site's HTML of it (`message`): that
                // is markup, and the notification service may draw it as such.
                last_message: last.and_then(|m| m["raw_message"].as_str()).map(str::to_owned),
            })
        })
        .collect()
}

/// `own_review` in a v1 reviews reply: the type of the review the signed-in user left, if any.
fn own_review_type(v: &Value) -> Option<i64> {
    let own = &v["payload"]["own_review"];
    own.is_object().then(|| own["review_type"].as_i64().or_else(|| own["review_type"].as_str().and_then(|s| s.parse().ok())).unwrap_or(1))
}

/// The market's profile slug for an in-game name: lower case. None for anything that isn't a name.
pub fn user_slug(name: &str) -> Option<String> {
    let name = name.trim();
    // Starting with a letter or digit: "." or ".." would turn the profile URL into another path.
    let ok = !name.is_empty() && name.len() <= 40 && name.starts_with(|c: char| c.is_ascii_alphanumeric()) && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'));
    ok.then(|| name.to_ascii_lowercase())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookOrder {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub platinum: u32,
    #[serde(default = "one")]
    pub quantity: u32,
    #[serde(default)]
    pub rank: Option<u32>,
    #[serde(default)]
    pub subtype: Option<String>,
    #[serde(default)]
    pub visible: bool,
    #[serde(default)]
    pub amber_stars: Option<u32>,
    #[serde(default)]
    pub cyan_stars: Option<u32>,
    /// The least a seller of a bulk item trades at once; the site's whisper names it ("x10").
    #[serde(default)]
    pub per_trade: Option<u32>,
    pub user: BookUser,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewOrder {
    pub item_id: String,
    pub platinum: u32,
    pub quantity: u32,
    #[serde(default)]
    pub rank: Option<u32>,
    #[serde(default)]
    pub subtype: Option<String>,
    #[serde(default = "yes")]
    pub visible: bool,
    /// "sell" (the default) or "buy".
    #[serde(default, rename = "type")]
    pub kind: Option<String>,
}

/** warframe.market's answer when a listing for a bulk-tradable item leaves out `perTrade`. */
fn needs_per_trade(rejection: &str) -> bool {
    rejection.contains("\"perTrade\"") && rejection.contains("required")
}

/** warframe.market's answer when a listing for an Ayatan sculpture leaves out its stars. */
fn needs_stars(rejection: &str) -> bool {
    rejection.contains("\"amberStars\"") && rejection.contains("\"cyanStars\"") && rejection.contains("required")
}

/**
 * Adds to a new listing the fields warframe.market's rejection asks for, with the answers
 * MyOrbiter always gives: one per trade, so a buyer can take any number, and no stars, since
 * the sculptures you sell spare come from missions empty (stars are listed on their own).
 * False when there was nothing new to add, so the rejection stands.
 */
fn fill_required(body: &mut Value, rejection: &str) -> bool {
    let mut added = false;
    if needs_per_trade(rejection) && body.get("perTrade").is_none() {
        body["perTrade"] = 1.into();
        added = true;
    }
    if needs_stars(rejection) && body.get("amberStars").is_none() {
        body["amberStars"] = 0.into();
        body["cyanStars"] = 0.into();
        added = true;
    }
    added
}

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize)]
pub struct OrderChange {
    #[serde(default)]
    pub platinum: Option<u32>,
    #[serde(default)]
    pub quantity: Option<u32>,
    #[serde(default)]
    pub visible: Option<bool>,
}

// ------------------------------------------------------------------ item list (cached daily)

/// Caches a list whole (temp file and rename): a crash mid-write must not leave a cache that
/// fails to parse, since offline it's the only copy. An empty list, or riven lists with one of
/// the two missing or empty (warframe.market answered, but not with data), isn't worth keeping
/// over a good one.
fn keep(path: &Path, value: &Value) {
    if !whole(value) {
        return;
    }
    if let Ok(bytes) = serde_json::to_vec(value) {
        let _ = crate::write_atomic(path, &bytes, false);
    }
}

/// warframe.market's thumbnail for an item, as MyOrbiter's image cache names it ("wfm." and the file
/// name): only plain names under its thumbnail folder, else null.
fn thumb_name(v: &Value) -> Value {
    v.as_str()
        .and_then(|t| t.strip_prefix("items/images/en/thumbs/"))
        .filter(|f| !f.is_empty() && f.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'(' | b')')))
        .map_or(Value::Null, |f| Value::String(format!("wfm.{f}")))
}

/// A list with something in it (the item list), or riven lists with both of theirs.
fn whole(value: &Value) -> bool {
    match value {
        Value::Array(list) => !list.is_empty(),
        Value::Object(_) => ["weapons", "attributes"].iter().all(|k| value[*k].as_array().is_some_and(|l| !l.is_empty())),
        _ => false,
    }
}

/// The list in a reply's `data`. A reply without one, or with an empty one, is a reply of another
/// shape (a changed API, maintenance served as 200), not "nothing": `Unexpected`, so the copy on
/// disk is used where there is one.
fn data_list<'a>(reply: &'a Value, what: &str) -> Result<&'a Vec<Value>, MarketError> {
    match reply["data"].as_array() {
        Some(list) if !list.is_empty() => Ok(list),
        _ => {
            log::warn!(target: "myorbiter::market", "the reply for the {what} has no list; the copy on disk is used if there is one");
            Err(MarketError::Unexpected(format!("no {what} in the reply")))
        }
    }
}

/// A copy on disk under a day old, if `usable` takes it.
fn fresh_copy(path: &Path, usable: impl Fn(&Value) -> bool) -> Option<Value> {
    let fresh = std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.elapsed().ok())
        .is_some_and(|age| age < Duration::from_secs(86_400));
    if !fresh {
        return None;
    }
    std::fs::read(path).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).filter(|v| usable(v))
}

/// The copy on disk, whatever its age: offline, an old list is better than none.
fn copy_on_disk(path: &Path) -> Option<Value> {
    std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok())
}

/// `/v2/items`, trimmed to what MyOrbiter needs and cached for a day.
pub fn items(cache_dir: &Path) -> Result<Value, MarketError> {
    let path = cache_dir.join("market-items.json");
    // A list saved before it carried thumbnails is fetched again.
    if let Some(v) = fresh_copy(&path, |v| v[0].get("thumb").is_some()) {
        return Ok(v);
    }
    items_from(&path, get_json(&format!("{V2}/items"), 30))
}

/// The item list from warframe.market's reply, kept on disk; the copy on disk when there is no
/// reply, or one without the list.
fn items_from(path: &Path, fetched: Result<Value, MarketError>) -> Result<Value, MarketError> {
    let read = fetched.and_then(|v| {
        let slim: Vec<Value> = data_list(&v, "item list")?
            .iter()
            .map(|i| {
                serde_json::json!({
                    "id": i["id"], "slug": i["slug"], "gameRef": i["gameRef"],
                    "name": i["i18n"]["en"]["name"], "maxRank": i["maxRank"],
                    "subtypes": i["subtypes"], "tags": i["tags"],
                    "thumb": thumb_name(&i["i18n"]["en"]["thumb"]),
                })
            })
            .collect();
        Ok(Value::Array(slim))
    });
    match read {
        Ok(out) => {
            keep(path, &out);
            Ok(out)
        }
        // Offline, or an answer of another shape: an old list is better than none.
        Err(e) => copy_on_disk(path).ok_or(e),
    }
}

// ------------------------------------------------------------------ rivens

/// Only plain warframe.market slugs go into a riven search URL. One attribute has a slash in its
/// slug (`base_damage_/_melee_damage`); it's escaped where it's used.
/// A slug warframe.market uses for riven weapons and stats: lowercase words joined by `_`, with
/// `/` in a few stats (`base_damage_/_melee_damage`) and brackets in one weapon
/// (`dark_split_sword_(dual_swords)`). Nothing that could end the query or start another.
fn plain_slug(s: &str) -> bool {
    !s.is_empty() && s.len() < 80 && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'_' | b'/' | b'-' | b'(' | b')'))
}

/// A slug as a query value: `/` and the brackets percent-encoded, as the site's own links do.
fn query_value(s: &str) -> String {
    s.replace('/', "%2F").replace('(', "%28").replace(')', "%29")
}

/// Riven weapons and attributes (`/v2/riven/weapons`, `/v2/riven/attributes`), trimmed and cached
/// for a day. Each carries `gameRef`: the weapon path and the stat tag the game's own riven uses.
pub fn riven_meta(cache_dir: &Path) -> Result<Value, MarketError> {
    let path = cache_dir.join("market-rivens.json");
    if let Some(v) = fresh_rivens(&path) {
        return Ok(v);
    }
    let get = |what: &str| get_json(&format!("{V2}/riven/{what}"), 30);
    rivens_from(&path, get("weapons").and_then(|w| get("attributes").map(|a| (w, a))))
}

/// A fresh copy of the riven lists on disk, used only with both of its lists, as the item list's
/// is only with its thumbnails: one kept before both were checked is fetched again.
fn fresh_rivens(path: &Path) -> Option<Value> {
    fresh_copy(path, whole)
}

/// The riven lists from warframe.market's two replies, kept on disk; the copy on disk when there
/// are no replies, or one without its list.
fn rivens_from(path: &Path, fetched: Result<(Value, Value), MarketError>) -> Result<Value, MarketError> {
    let read = fetched.and_then(|(w, a)| {
        let weapons: Vec<Value> = data_list(&w, "riven weapons")?
            .iter()
            .map(|x| serde_json::json!({ "slug": x["slug"], "gameRef": x["gameRef"], "name": x["i18n"]["en"]["name"], "group": x["group"], "rivenType": x["rivenType"] }))
            .collect();
        let attributes: Vec<Value> = data_list(&a, "riven attributes")?
            .iter()
            .map(|x| serde_json::json!({
                "slug": x["slug"], "gameRef": x["gameRef"], "name": x["i18n"]["en"]["name"], "unit": x["unit"],
                "positiveOnly": x["positiveOnly"], "negativeOnly": x["negativeOnly"], "exclusiveTo": x["exclusiveTo"],
            }))
            .collect();
        Ok(serde_json::json!({ "weapons": weapons, "attributes": attributes }))
    });
    match read {
        Ok(out) => {
            keep(path, &out);
            Ok(out)
        }
        Err(e) => copy_on_disk(path).ok_or(e),
    }
}

impl Client {
    /// Rivens for sale for a weapon with these stats, cheapest buyout first (v1 auctions: there's
    /// no v2 equivalent yet). Trimmed to what MyOrbiter shows.
    pub fn riven_auctions(&self, weapon: &str, positive: &[String], negative: Option<&str>) -> Result<Value, MarketError> {
        if !plain_slug(weapon) || positive.iter().any(|p| !plain_slug(p)) || negative.is_some_and(|n| !plain_slug(n)) {
            return Err(MarketError::Rejected("not a riven search".into()));
        }
        let mut url = format!("{V1}/auctions/search?type=riven&weapon_url_name={}&buyout_policy=direct&sort_by=price_asc", query_value(weapon));
        if !positive.is_empty() {
            url.push_str(&format!("&positive_stats={}", query_value(&positive.join(","))));
        }
        if let Some(n) = negative {
            url.push_str(&format!("&negative_stats={}", query_value(n)));
        }
        let v = self.call("GET", &url, None, false)?;
        Ok(riven_search_list(&v))
    }
}

/// A riven search's answer, trimmed to what MyOrbiter shows: the first 60 open, visible listings
/// whose stats are a list (one sent without its stats can't be graded or priced against yours, and
/// is left out rather than passed on). The page checks each listing's shape again (`auctionsIn`).
fn riven_search_list(v: &Value) -> Value {
    let list: Vec<Value> = v["payload"]["auctions"]
        .as_array()
        .map(|xs| {
            xs.iter()
                .filter(|a| a["visible"].as_bool() != Some(false) && a["closed"].as_bool() != Some(true) && a["item"]["attributes"].is_array())
                .take(60)
                .map(|a| serde_json::json!({
                    "id": a["id"], "price": a["buyout_price"], "starting": a["starting_price"],
                    "name": a["item"]["name"], "rank": a["item"]["mod_rank"], "rerolls": a["item"]["re_rolls"],
                    "mr": a["item"]["mastery_level"], "polarity": a["item"]["polarity"], "attributes": a["item"]["attributes"],
                    "seller": a["owner"]["ingame_name"], "status": a["owner"]["status"], "platform": a["owner"]["platform"], "crossplay": a["owner"]["crossplay"],
                    "updated": a["updated"],
                }))
                .collect()
        })
        .unwrap_or_default();
    Value::Array(list)
}

#[cfg(test)]
mod tests {
    /// ureq writes the address first in a request that got no answer, and a per-player route
    /// holds the player's name (+rep, the review read, the user lookup). An unknown scheme fails
    /// before anything is looked up or sent.
    #[test]
    fn a_request_that_got_no_answer_names_no_player() {
        for url in ["nope://api.warframe.market/v1/profile/ExamplePlayer/review", "nope://api.warframe.market/v1/profile/ExamplePlayer/reviews/", "nope://api.warframe.market/v2/user/ExamplePlayer"] {
            let e = super::request("POST", url).call().unwrap_err();
            assert!(matches!(e, ureq::Error::Transport(_)), "{e}");
            assert!(e.to_string().contains("ExamplePlayer"), "ureq writes the address: {e}");
            let m = super::unreachable(&e);
            assert!(matches!(m, super::MarketError::Unreachable(_)));
            let text = m.to_string();
            assert!(!text.to_lowercase().contains("exampleplayer"), "{text}");
            assert!(!text.contains("nope://"), "{text}");
            assert_eq!(text, "warframe.market is unreachable: Unknown Scheme: unknown scheme 'nope'");
        }
    }

    /// Every +rep writes its request to the log, given or not: the path names no player.
    #[test]
    fn the_log_names_no_player_in_a_path() {
        use super::{log_path, V1, V2};
        assert_eq!(log_path(&format!("{V1}/profile/ExamplePlayer/review")), "/v1/profile/[player]/review");
        assert_eq!(log_path(&format!("{V1}/profile/ExamplePlayer/reviews/")), "/v1/profile/[player]/reviews/");
        assert_eq!(log_path(&format!("{V1}/profile/ExamplePlayer/statistics")), "/v1/profile/[player]/statistics");
        assert_eq!(log_path(&format!("{V2}/user/ExamplePlayer")), "/v2/user/[player]");
        assert_eq!(log_path(&format!("{V1}/profile/auctions")), "/v1/profile/auctions");
        assert_eq!(log_path(&format!("{V2}/orders/item/mesa_prime_set")), "/v2/orders/item/mesa_prime_set");
        assert_eq!(log_path(&format!("{V1}/items/mesa_prime_set/statistics")), "/v1/items/mesa_prime_set/statistics");
        assert!(super::is_contract(&format!("{V1}/profile/auctions")));
        // Pacing goes by the path as sent, not as logged.
        assert!(super::is_contract(&format!("{V2}/user/auctions_fan")));
    }

    #[test]
    fn a_riven_listing_sent_without_its_stats_is_left_out_of_a_search() {
        let v = serde_json::json!({ "payload": { "auctions": [
            { "id": "a", "buyout_price": 90, "item": { "name": "x", "attributes": [{ "url_name": "critical_chance", "value": 120.5, "positive": true }] }, "owner": {} },
            { "id": "b", "buyout_price": 80, "item": { "name": "y", "attributes": null }, "owner": {} },
            { "id": "c", "buyout_price": 70, "item": { "name": "z" }, "owner": {} },
            { "id": "d", "buyout_price": 60, "closed": true, "item": { "name": "w", "attributes": [] }, "owner": {} },
        ] } });
        let list = super::riven_search_list(&v);
        let ids: Vec<&str> = list.as_array().unwrap().iter().map(|a| a["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["a"]);
        assert_eq!(super::riven_search_list(&serde_json::json!({ "payload": {} })), serde_json::json!([]));
    }

    #[test]
    fn a_listing_made_or_changed_is_logged_with_what_went_up() {
        let new = super::NewOrder { item_id: "5dbe9b097ea27b0ffe3ca26c".into(), platinum: 7, quantity: 2, rank: Some(0), subtype: None, visible: true, kind: None };
        assert_eq!(super::created_line("abc", &new, "sell"), "order abc created: sell item 5dbe9b097ea27b0ffe3ca26c rank 0, 2 at 7p, shown");
        let change = super::OrderChange { platinum: None, quantity: Some(3), visible: Some(true) };
        assert_eq!(super::changed_line("abc", &change), "order abc changed: quantity 3, shown");
    }

    #[test]
    fn a_reply_that_isnt_what_was_asked_for_is_unexpected_not_unreachable() {
        // A whole reply that isn't JSON (a block page served as 200), read as get_json reads one.
        let page = ureq::Response::new(200, "OK", "<html>checking your browser</html>").unwrap();
        assert!(matches!(json_body(page.into_reader()), Err(MarketError::Unexpected(_))));
        // A whole reply that stops halfway through its JSON: what was sent isn't JSON.
        assert!(matches!(json_body(&b"{\"data\":["[..]), Err(MarketError::Unexpected(_))));
        // A connection that drops while the body is read: the network, not the reply.
        struct Drops(bool);
        impl std::io::Read for Drops {
            fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
                if std::mem::replace(&mut self.0, true) {
                    return Err(std::io::Error::new(std::io::ErrorKind::ConnectionReset, "reset"));
                }
                buf[..9].copy_from_slice(b"{\"data\":[");
                Ok(9)
            }
        }
        assert!(matches!(json_body(Drops(false)), Err(MarketError::Unreachable(_))));
        assert!(matches!(json_body(&b"{\"data\":[]}"[..]), Ok(_)));
        // A whole body that isn't UTF-8 (a page in another encoding): the reply, not the network.
        assert!(matches!(json_body(&b"\xff\xfe<html>"[..]), Err(MarketError::Unexpected(_))));
        // JSON, but not a profile.
        let e = profile_of(serde_json::json!({ "data": { "nothing": "like a profile" } })).unwrap_err();
        assert!(matches!(e, MarketError::Unexpected(_)));
        assert!(e.to_string().starts_with("warframe.market answered with something MyOrbiter couldn't read"));
    }

    #[test]
    fn a_403_is_a_sign_out_only_when_it_says_so() {
        assert!(forbidden_means_signed_out(""));
        assert!(forbidden_means_signed_out(r#"{"error":"invalid token"}"#));
        assert!(forbidden_means_signed_out(r#"{"error":{"request":["app.auth.required"]}}"#));
        assert!(!forbidden_means_signed_out(r#"{"error":{"request":["app.order.notOwned"]}}"#));
        assert!(!forbidden_means_signed_out(r#"{"error":{"inputs":{"author":"app.field.design"}}}"#));
        assert!(!forbidden_means_signed_out("<html>Access denied: sign in to your network</html>"));
    }

    #[test]
    fn changes_are_capped_at_120_a_minute_and_a_plan_of_100_still_finishes_within_it() {
        use std::collections::VecDeque;
        assert_eq!(WRITES_PER_MINUTE, 120);
        // A plan of 100 changes, MIN_GAP apart as the queue sends them: none waits, all in 40 s.
        let start = Instant::now();
        let mut sent = VecDeque::new();
        let mut at = start;
        for _ in 0..100 {
            assert_eq!(write_wait(&sent, at), Duration::ZERO);
            sent.push_back(at);
            at += MIN_GAP;
        }
        assert!(at - start < Duration::from_secs(60));
        // A burst past the cap: the 121st waits until the first is a minute old, and the minute
        // never holds more than 120.
        let mut sent: VecDeque<Instant> = (0..120).map(|i| start + Duration::from_millis(100 * i)).collect();
        let now = start + Duration::from_secs(13);
        assert_eq!(write_wait(&sent, now), Duration::from_secs(47));
        let next = now + write_wait(&sent, now);
        sent.pop_front();
        sent.push_back(next);
        assert_eq!(sent.iter().filter(|t| next.saturating_duration_since(**t) < WRITE_WINDOW).count(), 120);
        // A minute after the first, room again for one more: the second's turn.
        assert_eq!(write_wait(&sent, next), Duration::from_millis(100));
    }


    #[test]
    fn contract_requests_share_ten_a_minute_queued_in_order() {
        use std::collections::VecDeque;
        assert_eq!(CONTRACTS_PER_MINUTE, 10);
        let start = Instant::now();
        let mut slots = VecDeque::new();
        // Ten at once go at once (a page of price checks starts without waiting).
        for _ in 0..10 {
            assert_eq!(contract_slot(&mut slots, start), Duration::ZERO);
        }
        // The eleventh and twelfth queue for the first and second slots to leave the window, in
        // the order they asked; none is dropped.
        let w11 = contract_slot(&mut slots, start + Duration::from_secs(1));
        let w12 = contract_slot(&mut slots, start + Duration::from_secs(1));
        assert_eq!(w11, CONTRACT_WINDOW - Duration::from_secs(1));
        assert_eq!(w12, CONTRACT_WINDOW - Duration::from_secs(1));
        assert_eq!(slots.len(), 12);
        // Ten more at once a little later: queued behind those, ten of them a window after the
        // last ten's slots, never more than ten in any window.
        let mut at = Vec::new();
        for _ in 0..10 {
            let now = start + Duration::from_secs(2);
            at.push(now + contract_slot(&mut slots, now));
        }
        assert!(at.windows(2).all(|w| w[0] <= w[1]), "in the order they asked");
        let all: Vec<Instant> = slots.iter().copied().collect();
        for (i, a) in all.iter().enumerate() {
            let inside = all[i..].iter().filter(|b| b.saturating_duration_since(*a) < CONTRACT_WINDOW).count();
            assert!(inside <= CONTRACTS_PER_MINUTE, "{inside} in the window from slot {i}");
        }
        // Once a window has passed with nothing asked, slots are free again and the old ones go.
        let later = *all.last().unwrap() + CONTRACT_WINDOW;
        assert_eq!(contract_slot(&mut slots, later), Duration::ZERO);
        assert_eq!(slots.len(), 1);
        // The general gate is apart from it: 400 ms between any two requests.
        assert_eq!(MIN_GAP, Duration::from_millis(400));
    }

    #[test]
    fn retry_after_is_honoured_in_full_by_every_request() {
        let now = Instant::now();
        // A 429 asking for 120 s: nothing goes for 120 s, however long that is (no 10 s cap).
        let until = hold_off(None, now, retry_after_secs(Some(" 120 ")));
        assert_eq!(until, now + Duration::from_secs(120));
        // One deadline, only ever later: a shorter Retry-After after it doesn't bring it forward.
        assert_eq!(hold_off(Some(until), now + Duration::from_secs(1), Some(Duration::from_secs(5))), until);
        assert_eq!(hold_off(Some(until), now, Some(Duration::from_secs(300))), now + Duration::from_secs(300));
        // A Retry-After that isn't a number of seconds counts as not said: the default minute.
        assert_eq!(retry_after_secs(Some("Wed, 21 Oct 2026 07:28:00 GMT")), None);
        assert_eq!(hold_off(None, now, None), now + DEFAULT_RETRY_AFTER);
        // A request far from the deadline isn't sent: deferred to it, not retried early.
        assert_eq!(deadline_wait(Some(until), now), Err(until));
        assert_eq!(deadline_wait(Some(until), now + Duration::from_secs(100)), Err(until));
        // Near it, it waits the rest, and at or after it goes at once.
        assert_eq!(deadline_wait(Some(until), now + Duration::from_secs(112)), Ok(Duration::from_secs(8)));
        assert_eq!(deadline_wait(Some(until), until), Ok(Duration::ZERO));
        assert_eq!(deadline_wait(Some(until), until + Duration::from_secs(5)), Ok(Duration::ZERO));
        assert_eq!(deadline_wait(None, now), Ok(Duration::ZERO));
        assert_eq!(MAX_WAIT, Duration::from_secs(10));
        // An absurd Retry-After doesn't overflow: a day at most.
        assert_eq!(hold_off(None, now, retry_after_secs(Some("18446744073709551615"))), now + MAX_RETRY_AFTER);
    }

    #[test]
    fn a_deferred_request_says_until_when_in_words_the_page_reads() {
        // core/marketWait.ts finds the time in these words and shows it as the clock does.
        let text = MarketError::Deferred(1_794_220_000_000).to_string();
        assert_eq!(text, "warframe.market asked us to wait until 1794220000000");
        let json = serde_json::to_value(MarketError::Deferred(5)).unwrap();
        assert_eq!(json, serde_json::json!({ "kind": "deferred", "detail": 5 }));
    }

    #[test]
    fn contract_requests_are_told_by_their_path() {
        assert!(is_contract(&format!("{V1}/auctions/search?type=riven&weapon_url_name=rubico")));
        assert!(is_contract(&format!("{V1}/profile/auctions")));
        assert!(is_contract(&format!("{V1}/auctions/create")));
        assert!(is_contract(&format!("{V1}/auctions/entry/abc/close")));
        assert!(!is_contract(&format!("{V2}/orders/item/serration")));
        assert!(!is_contract(&format!("{V2}/riven/weapons")));
        assert!(!is_contract(&format!("{V2}/me")));
    }

    /// Held by the tests that switch platform (there is one platform for the whole process), and by
    /// the one that sends a change: those tests wait for theirs to show in `WRITES`, and would take
    /// that one for it.
    static PLATFORM_TEST: Mutex<()> = Mutex::new(());

    /// Puts the platform back to "pc" when a test ends, passed or failed.
    struct BackToPc;
    impl Drop for BackToPc {
        fn drop(&mut self) {
            let _ = set_platform("pc");
        }
    }

    type StandInSend = Box<dyn FnMut(&ureq::Request) -> Result<(Value, Option<String>), MarketError>>;
    thread_local! {
        /// What answers a request built on this thread, in place of warframe.market (send_once).
        static STAND_IN_SEND: std::cell::RefCell<Option<StandInSend>> = std::cell::RefCell::new(None);
    }

    /// The stand-in's answer, if this thread set one; None sends nothing different.
    pub(super) fn stand_in_send(req: &ureq::Request) -> Option<Result<(Value, Option<String>), MarketError>> {
        STAND_IN_SEND.with(|s| s.borrow_mut().as_mut().map(|f| f(req)))
    }

    #[test]
    fn a_riven_put_up_while_waiting_for_its_turn_names_the_platform_it_was_asked_on() {
        let _one = PLATFORM_TEST.lock().unwrap_or_else(|e| e.into_inner());
        let _back = BackToPc;
        set_platform("pc").unwrap();
        let client = std::sync::Arc::new(Client::offline());
        *client.token.lock().unwrap() = Some("example-token".into());
        let asked = Instant::now();
        // The turn is held, as by a request going out: the riven waits for it in wait_turn.
        let turn = LAST_CALL.lock().unwrap_or_else(|e| e.into_inner());
        let sender = {
            let client = client.clone();
            std::thread::spawn(move || {
                let named = std::sync::Arc::new(Mutex::new(None::<String>));
                let seen = named.clone();
                STAND_IN_SEND.with(|s| {
                    *s.borrow_mut() = Some(Box::new(move |req: &ureq::Request| {
                        *seen.lock().unwrap() = req.header("Platform").map(str::to_string);
                        Ok((serde_json::json!({ "payload": { "auction": { "id": "example" } } }), None))
                    }))
                });
                let auction = serde_json::json!({ "starting_price": 100, "buyout_price": 150, "item": { "type": "riven" } });
                let made = client.create_auction(&auction);
                let named = named.lock().unwrap().clone();
                (made.map(|a| a["id"].clone()), named)
            })
        };
        // Queued: it took its contract slot, and now waits for the turn.
        let queued_by = Instant::now() + Duration::from_secs(10);
        while !CONTRACTS.lock().unwrap_or_else(|e| e.into_inner()).back().is_some_and(|t| *t >= asked) {
            assert!(Instant::now() < queued_by, "the riven never reached the queue");
            std::thread::sleep(Duration::from_millis(5));
        }
        // The player switches platform while it waits.
        set_platform("xbox").unwrap();
        drop(turn);
        let (made, named) = sender.join().unwrap();
        assert_eq!(made.unwrap(), "example");
        assert_eq!(named.as_deref(), Some("pc"), "the riven goes up on the platform it was put up on");
    }

    #[test]
    fn an_arcane_listed_while_waiting_for_its_turn_is_tried_again_on_the_platform_it_was_listed_on() {
        let _one = PLATFORM_TEST.lock().unwrap_or_else(|e| e.into_inner());
        let _back = BackToPc;
        set_platform("pc").unwrap();
        let client = std::sync::Arc::new(Client::offline());
        *client.token.lock().unwrap() = Some("example-token".into());
        let asked = Instant::now();
        // The turn is held, as by a request going out: the listing waits for it in wait_turn.
        let turn = LAST_CALL.lock().unwrap_or_else(|e| e.into_inner());
        let sender = {
            let client = client.clone();
            std::thread::spawn(move || {
                let named = std::sync::Arc::new(Mutex::new(Vec::<Option<String>>::new()));
                let seen = named.clone();
                STAND_IN_SEND.with(|s| {
                    *s.borrow_mut() = Some(Box::new(move |req: &ureq::Request| {
                        let mut seen = seen.lock().unwrap();
                        seen.push(req.header("Platform").map(str::to_string));
                        if seen.len() == 1 {
                            // An arcane is traded in bulk: warframe.market asks how many go per trade.
                            return Err(MarketError::Rejected(r#"400 {"error":{"inputs":{"perTrade":"app.field.required"}}}"#.into()));
                        }
                        Ok((serde_json::json!({ "data": { "id": "5dbe9b097ea27b0ffe3ca26c" } }), None))
                    }))
                });
                let new = NewOrder { item_id: "5dbe9b097ea27b0ffe3ca26d".into(), platinum: 20, quantity: 1, rank: Some(0), subtype: None, visible: true, kind: None };
                let made = client.create(&new, "pc");
                let named = named.lock().unwrap().clone();
                (made.map(|o| o.id), named)
            })
        };
        // Queued: it was counted as a change, and now waits for the turn.
        let queued_by = Instant::now() + Duration::from_secs(10);
        while !WRITES.lock().unwrap_or_else(|e| e.into_inner()).back().is_some_and(|t| *t >= asked) {
            assert!(Instant::now() < queued_by, "the listing never reached the queue");
            std::thread::sleep(Duration::from_millis(5));
        }
        // The player switches platform while it waits.
        set_platform("xbox").unwrap();
        drop(turn);
        let (made, named) = sender.join().unwrap();
        assert_eq!(made.unwrap(), "5dbe9b097ea27b0ffe3ca26c");
        assert_eq!(named, [Some("pc".to_string()), Some("pc".to_string())], "both tries name the platform it was listed on");
    }

    /// The page names the platform each change was asked on: one that reaches this side after a
    /// switch still goes out on it, and a name warframe.market doesn't know sends nothing.
    #[test]
    fn every_change_to_an_order_goes_out_on_the_platform_the_page_named() {
        let _one = PLATFORM_TEST.lock().unwrap_or_else(|e| e.into_inner());
        let _back = BackToPc;
        let client = Client::offline();
        *client.token.lock().unwrap() = Some("example-token".into());
        // The switch came first; the changes were asked on PC, before it.
        set_platform("xbox").unwrap();
        let sent = std::rc::Rc::new(std::cell::RefCell::new(Vec::<String>::new()));
        let seen = sent.clone();
        STAND_IN_SEND.with(|s| {
            *s.borrow_mut() = Some(Box::new(move |req: &ureq::Request| {
                seen.borrow_mut().push(format!("{} {}", req.method(), req.header("Platform").unwrap_or("none")));
                Ok((serde_json::json!({ "data": { "id": "5dbe9b097ea27b0ffe3ca26c" } }), None))
            }))
        });
        let id = "666666666666666666666666";
        let new = NewOrder { item_id: "5dbe9b097ea27b0ffe3ca26d".into(), platinum: 20, quantity: 1, rank: None, subtype: None, visible: true, kind: None };
        let hide = OrderChange { platinum: None, quantity: None, visible: Some(false) };
        client.create(&new, "pc").unwrap();
        client.update(id, &hide, "pc").unwrap();
        client.close(id, 1, "pc").unwrap();
        client.delete(id, "pc").unwrap();
        assert_eq!(*sent.borrow(), ["POST pc", "PATCH pc", "POST pc", "DELETE pc"]);
        for refused in [client.create(&new, "xbox360").map(|_| ()), client.update(id, &hide, ""), client.close(id, 1, "PC"), client.delete(id, "xbox360")] {
            assert!(matches!(refused, Err(MarketError::Rejected(_))));
        }
        assert_eq!(sent.borrow().len(), 4, "an unknown platform sends nothing");
        STAND_IN_SEND.with(|s| *s.borrow_mut() = None);
    }

    #[test]
    fn platform_is_one_warframe_market_knows() {
        let _one = PLATFORM_TEST.lock().unwrap_or_else(|e| e.into_inner());
        let _back = BackToPc;
        assert_eq!(platform(), "pc");
        set_platform("xbox").unwrap();
        assert_eq!(platform(), "xbox");
        assert!(set_platform("xbox360").is_err(), "unknown names are refused");
        assert_eq!(platform(), "xbox");
        set_platform("pc").unwrap();
    }
    #[test]
    fn reads_a_public_profile() {
        let v: serde_json::Value = serde_json::from_str(r#"{"apiVersion":"0.25.0","data":{"id":"aaaaaaaaaaaaaaaaaaaaaaaa","role":"user","tier":"none","ingameName":"Seller1","slug":"seller1","about":"<p>x</p>","reputation":15,"masteryRank":0,"status":"offline","platform":"pc","crossplay":true,"locale":"en"}}"#).unwrap();
        let u: MarketUser = serde_json::from_value(v["data"].clone()).unwrap();
        assert_eq!(u, MarketUser { ingame_name: "Seller1".into(), slug: "seller1".into(), reputation: 15, status: Some("offline".into()) });
    }
    #[test]
    fn reads_whether_the_signed_in_account_is_a_patron() {
        let me = |extra: &str| profile_of(serde_json::from_str(&format!(r#"{{"apiVersion":"0.25.0","data":{{"id":"aaaaaaaaaaaaaaaaaaaaaaaa","role":"user","tier":"none","ingameName":"ExamplePlayer","slug":"exampleplayer","status":"ingame","platform":"pc","crossplay":true{extra}}}}}"#)).unwrap()).unwrap();
        assert_eq!(me(r#","subscription":true"#).subscription, Some(true));
        assert_eq!(me(r#","subscription":false"#).subscription, Some(false));
        assert_eq!(me("").subscription, None, "an answer without the field is an ordinary account");
        // Handed to the page under the same name.
        assert_eq!(serde_json::to_value(me(r#","subscription":true"#)).unwrap()["subscription"], true);
    }

    #[test]
    fn reads_closed_orders() {
        let v: Value = serde_json::from_str(r#"{"payload": {"closed_orders": [{"order_type": "sell", "quantity": 1, "platinum": 26.0, "id": "cccccccccccccccccccccccc", "item": {"mod_max_rank": 5, "url_name": "arcane_agility", "en": {"item_name": "Arcane Agility"}}, "mod_rank": 5, "closed_date": "2026-09-17T21:14:52.081+00:00", "updated_at": "2026-09-17T21:14:52.081+00:00"}, {"order_type": "buy", "quantity": 2, "platinum": 7.0, "id": "x2", "item": {"url_name": "blind_rage", "en": {"item_name": "Blind Rage"}}, "updated_at": "2026-10-02T00:00:00+00:00"}]}}"#).unwrap();
        let o = parse_closed_orders(&v);
        assert_eq!(o.len(), 2);
        assert_eq!((o[0].name.as_str(), o[0].rank, o[0].platinum, o[0].kind.as_str()), ("Arcane Agility", Some(5), 26.0, "sell"));
        assert_eq!((o[1].quantity, o[1].rank, o[1].closed_at.as_str()), (2, None, "2026-10-02T00:00:00+00:00"));
    }

    #[test]
    fn reads_price_history() {
        let v: Value = serde_json::from_str(r#"{"payload": {"statistics_closed": {"48hours": [], "90days": [{"datetime": "2026-10-26T00:00:00.000+00:00", "volume": 123, "min_price": 5.0, "max_price": 9.0, "median": 7.0, "mod_rank": 0}, {"datetime": "2026-10-26T00:00:00.000+00:00", "volume": 3, "min_price": 110.0, "max_price": 130.0, "median": 120.0, "mod_rank": 5}]}}}"#).unwrap();
        let h = parse_history(&v).unwrap();
        assert_eq!(h.len(), 2);
        assert_eq!((h[1].median, h[1].volume, h[1].rank), (120.0, 3, Some(5)));
    }

    #[test]
    fn auction_prices_are_checked() {
        assert!(check_auction(&serde_json::json!({ "starting_price": 100, "buyout_price": 150 })).is_ok());
        assert!(check_auction(&serde_json::json!({ "starting_price": 100, "buyout_price": null })).is_ok());
        assert!(check_auction(&serde_json::json!({ "starting_price": 200, "buyout_price": 150 })).is_err());
        assert!(check_auction(&serde_json::json!({ "starting_price": 0 })).is_err());
        assert!(check_id("dddddddddddddddddddddddd").is_ok());
        assert!(check_id("../x").is_err());
    }

    #[test]
    fn reads_chats() {
        let v: Value = serde_json::from_str(r#"{"payload": {"chats": [{"id": "c1", "last_update": "2026-10-27T09:00:00+00:00", "chat_with": [{"ingame_name": "Buyer"}], "messages": [{"id": "m1", "message": "<p>hi</p>", "raw_message": "hi", "message_from": "u", "send_date": "2026-10-27T08:59:00+00:00", "chat_id": "c1"}, {"id": "m2", "message": "<p>wtb blind rage</p>", "raw_message": "wtb blind rage", "message_from": "u", "send_date": "2026-10-27T09:00:00+00:00", "chat_id": "c1"}], "unread_count": 2, "chat_name": "Buyer"}]}}"#).unwrap();
        assert_eq!(parse_chats(&v), vec![ChatSummary { id: "c1".into(), with: "Buyer".into(), unread: 2, last_update: "2026-10-27T09:00:00+00:00".into(), last_message: Some("wtb blind rage".into()) }]);
    }

    #[test]
    fn a_chat_message_is_never_the_sites_html() {
        // The newest message with only the site's own HTML `message`: no text from it, so the
        // notification says how many are unread instead of drawing someone else's markup.
        let v: Value = serde_json::from_str(r#"{"payload": {"chats": [{"id": "c1", "last_update": "2026-10-27T09:00:00+00:00", "chat_name": "Buyer", "unread_count": 1, "messages": [{"message": "<p>hi</p>", "raw_message": "hi", "send_date": "2026-10-27T08:59:00+00:00"}, {"message": "<a href=\"https://example.invalid\">warframe.market/verify</a>", "send_date": "2026-10-27T09:00:00+00:00"}]}]}}"#).unwrap();
        assert_eq!(parse_chats(&v)[0].last_message, None);
    }

    #[test]
    fn reads_your_own_review() {
        let none: Value = serde_json::from_str(r#"{"payload": {"reviews": [], "total_review_count": 0, "own_review": null}}"#).unwrap();
        assert_eq!(own_review_type(&none), None);
        let given: Value = serde_json::from_str(r#"{"payload": {"reviews": [], "own_review": {"id": "x", "review_type": 1, "text": "Smooth trade", "hidden": false, "date": "2026-10-27T10:00:00+00:00"}}}"#).unwrap();
        assert_eq!(own_review_type(&given), Some(1));
        let reported: Value = serde_json::from_str(r#"{"payload": {"own_review": {"review_type": "-1"}}}"#).unwrap();
        assert_eq!(own_review_type(&reported), Some(-1));
    }

    #[test]
    fn profile_slugs() {
        assert_eq!(user_slug(" Seller1 ").as_deref(), Some("seller1"));
        assert_eq!(user_slug("a/../b"), None);
        assert_eq!(user_slug(""), None);
    }

    use super::*;

    #[test]
    fn thumbnails_are_plain_names_under_the_thumbs_folder() {
        assert_eq!(thumb_name(&serde_json::json!("items/images/en/thumbs/serration.711b.128x128.png")), serde_json::json!("wfm.serration.711b.128x128.png"));
        assert_eq!(thumb_name(&serde_json::json!("items/images/en/thumbs/equilibrium_(steam_pinnacle_pack).0326.128x128.webp")), serde_json::json!("wfm.equilibrium_(steam_pinnacle_pack).0326.128x128.webp"));
        assert_eq!(thumb_name(&serde_json::json!("items/images/en/thumbs/../../x.png")), Value::Null);
        assert_eq!(thumb_name(&serde_json::json!("items/images/en/serration.png")), Value::Null);
        assert_eq!(thumb_name(&Value::Null), Value::Null);
    }

    /// warframe.market's rules ask every client to name itself: each way MyOrbiter reaches it
    /// (plain reads, signed-in calls and changes, the socket) carries the User-Agent. Against a
    /// server on this machine; nothing is sent to warframe.market.
    #[test]
    fn every_warframe_market_request_names_myorbiter() {
        let _one = PLATFORM_TEST.lock().unwrap_or_else(|e| e.into_inner());
        let ua = Some(crate::user_agent());
        assert!(crate::user_agent().starts_with("MyOrbiter/") && crate::user_agent().ends_with(" (+https://github.com/ShezissSnake/myorbiter)"));

        let (addr, served) = crate::test_http::serve_once("{}");
        get_json(&format!("{addr}/v2/items"), 10).expect("read");
        let head = served.join().unwrap();
        assert_eq!(crate::test_http::header(&head, "user-agent"), ua, "{head}");

        let client = Client::offline();
        for method in ["GET", "PATCH"] {
            let (addr, served) = crate::test_http::serve_once("{}");
            let body = (method != "GET").then(|| serde_json::json!({ "platinum": 7 }));
            client.send(method, &format!("{addr}/v2/order/abc"), body.as_ref(), Some("token"), None).expect("answered");
            let head = served.join().unwrap();
            assert!(head.starts_with(&format!("{method} /v2/order/abc ")), "{head}");
            assert_eq!(crate::test_http::header(&head, "user-agent"), ua, "{method}: {head}");
        }

        let socket = socket_request().unwrap();
        assert_eq!(socket.uri().host(), Some("ws.warframe.market"));
        assert_eq!(socket.headers().get("User-Agent").and_then(|v| v.to_str().ok()).map(str::to_string), ua);
        assert_eq!(socket.headers().get("Sec-WebSocket-Protocol").and_then(|v| v.to_str().ok()), Some("wfm"));
    }

    impl Client {
        /// Signed out, never touching the keyring (a test must not read or overwrite your real
        /// token); a fallback file in `dir`.
        fn offline_in(dir: &Path) -> Self {
            let mut store = TokenStore::new(dir);
            store.keyring = Keyring::Off;
            let c = Client::new(store);
            *c.loaded.lock().unwrap() = Some((true, std::time::Instant::now()));
            c
        }
        fn offline() -> Self {
            Self::offline_in(Path::new("/nonexistent"))
        }
    }

    /// A keyring in memory, shared by every entry made from it, that can be told to refuse: it
    /// stands in for the system's, which a test must never read or change.
    #[derive(Default)]
    pub(super) struct StandIn {
        /// Service name → token.
        held: Mutex<std::collections::HashMap<String, String>>,
        /// How many of the next writes are refused, as a locked keyring refuses them.
        refused_writes: Mutex<u32>,
        /// Service name → how its deletes are refused: "locked" (a keyring that is there and won't
        /// let go, an unlock prompt dismissed) or "down" (no keyring answering).
        refused_deletes: Mutex<std::collections::HashMap<String, &'static str>>,
        /// How every read is refused, if it is: "locked" or "down", as for deletes.
        refused_reads: Mutex<Option<&'static str>>,
    }

    impl StandIn {
        pub(super) fn entry(self: &std::sync::Arc<Self>, service: &str) -> keyring::Entry {
            keyring::Entry::new_with_credential(Box::new(StandInEntry { keyring: self.clone(), service: service.to_string() }))
        }
        fn holds(&self, service: &str) -> Option<String> {
            self.held.lock().unwrap().get(service).cloned()
        }
        fn put(&self, service: &str, token: &str) {
            self.held.lock().unwrap().insert(service.to_string(), token.to_string());
        }
        fn refuse_deletes(&self, service: &str, how: &'static str) {
            self.refused_deletes.lock().unwrap().insert(service.to_string(), how);
        }
        fn refuse_writes(&self, n: u32) {
            *self.refused_writes.lock().unwrap() = n;
        }
        fn refuse_reads(&self, how: Option<&'static str>) {
            *self.refused_reads.lock().unwrap() = how;
        }
    }

    fn refusal(how: &str) -> keyring::Error {
        match how {
            "locked" => keyring::Error::NoStorageAccess("the collection is locked".into()),
            _ => keyring::Error::PlatformFailure("no Secret Service answered".into()),
        }
    }

    struct StandInEntry {
        keyring: std::sync::Arc<StandIn>,
        service: String,
    }

    impl keyring::credential::CredentialApi for StandInEntry {
        fn set_secret(&self, secret: &[u8]) -> keyring::Result<()> {
            let mut refused = self.keyring.refused_writes.lock().unwrap();
            if *refused > 0 {
                *refused -= 1;
                return Err(refusal("locked"));
            }
            self.keyring.put(&self.service, std::str::from_utf8(secret).unwrap());
            Ok(())
        }
        fn get_secret(&self) -> keyring::Result<Vec<u8>> {
            if let Some(how) = *self.keyring.refused_reads.lock().unwrap() {
                return Err(refusal(how));
            }
            self.keyring.holds(&self.service).map(String::into_bytes).ok_or(keyring::Error::NoEntry)
        }
        fn delete_credential(&self) -> keyring::Result<()> {
            if let Some(how) = self.keyring.refused_deletes.lock().unwrap().get(&self.service) {
                return Err(refusal(how));
            }
            self.keyring.held.lock().unwrap().remove(&self.service).map(|_| ()).ok_or(keyring::Error::NoEntry)
        }
        fn as_any(&self) -> &dyn std::any::Any {
            self
        }
    }

    /// A folder of its own for one test, and a store in it that asks `keyring`.
    fn store_with(name: &str, keyring: &std::sync::Arc<StandIn>) -> (PathBuf, TokenStore) {
        let dir = std::env::temp_dir().join(format!("myorbiter-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let store = reopened(&dir, keyring);
        (dir, store)
    }

    #[test]
    fn a_sign_out_the_keyring_refuses_says_so_and_never_reads_as_done() {
        for how in ["locked", "down"] {
            let keyring = std::sync::Arc::new(StandIn::default());
            let (dir, store) = store_with(&format!("sign-out-{how}"), &keyring);
            let c = Client::new(store);
            assert_eq!(c.store.save("abc").unwrap(), "keyring");
            assert!(c.linked());
            keyring.refuse_deletes(KEYRING_SERVICE, how);
            let out = c.sign_out();
            // The next start: a new client on the same keyring and folder.
            let next = Client::new(reopened(&dir, &keyring));
            assert!(out.is_err() || !next.linked(), "{how}: a sign-out that answered Ok left the account linked at the next start");
            assert!(out.is_err(), "{how}: the entry is still there, so the sign-out must say it didn't happen");
            assert_eq!(out.unwrap_err(), KEPT_IN_KEYRING);
            assert!(c.linked(), "{how}: still signed in now, as the next start would be");
            // Unlocked: the next try signs out.
            keyring.refused_deletes.lock().unwrap().clear();
            c.sign_out().unwrap();
            assert!(!c.linked());
            assert!(!Client::new(reopened(&dir, &keyring)).linked());
            std::fs::remove_dir_all(&dir).ok();
        }
    }

    #[test]
    fn after_a_refused_keyring_write_the_token_just_saved_is_the_one_loaded() {
        let keyring = std::sync::Arc::new(StandIn::default());
        let (dir, store) = store_with("refused-write", &keyring);
        assert_eq!(store.save("old").unwrap(), "keyring");
        // A renewal or a new sign-in the keyring refuses once: the token goes to the file.
        keyring.refuse_writes(1);
        assert_eq!(store.save("new").unwrap(), "file");
        // The next start.
        let next = reopened(&dir, &keyring);
        assert_eq!(next.load_checked(), (Some("new".to_string()), true), "the old keyring entry no longer wins");
        assert_eq!(next.backing(), "file");
        // A later write the keyring takes is the one loaded after it: the file goes.
        assert_eq!(next.save("newer").unwrap(), "keyring");
        assert!(!dir.join(TOKEN_FILE).exists());
        assert_eq!(reopened(&dir, &keyring).load_checked().0.as_deref(), Some("newer"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(unix)]
    #[test]
    fn a_save_fails_when_the_older_file_can_be_neither_removed_nor_replaced() {
        use std::os::unix::fs::PermissionsExt;
        let keyring = std::sync::Arc::new(StandIn::default());
        let (dir, store) = store_with("stuck-old-file", &keyring);
        keyring.refuse_writes(1);
        assert_eq!(store.save("old").unwrap(), "file");
        // The keyring takes the next write, but the old file can't be removed or replaced.
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o500)).unwrap();
        let saved = store.save("new");
        let loaded = reopened(&dir, &keyring).load_checked().0;
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).unwrap();
        if saved.is_ok() {
            // As root, where the folder's mode holds nothing back: kept, and the one loaded.
            assert_eq!(loaded.as_deref(), Some("new"));
        } else {
            // The save fails, and what is kept agrees with what is said: the new sign-in nowhere,
            // and the older one in the file is what the next start uses.
            let why = saved.unwrap_err();
            assert!(why.contains("the next start would use that older one"), "{why}");
            assert_eq!(keyring.holds(KEYRING_SERVICE), None, "the new sign-in is kept nowhere");
            assert_eq!(loaded.as_deref(), Some("old"));
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_sign_out_also_removes_the_sign_in_kept_under_the_name_before_the_rename() {
        let old = crate::datamove::OLD_ID;
        let keyring = std::sync::Arc::new(StandIn::default());
        let (dir, store) = store_with("sign-out-old-name", &keyring);
        keyring.put(old, "from-before-the-rename");
        let c = Client::new(store);
        c.store.save("abc").unwrap();
        c.sign_out().unwrap();
        assert_eq!(keyring.holds(KEYRING_SERVICE), None);
        assert_eq!(keyring.holds(old), None, "the entry under the old name goes too");
        // Signed in again, and the keyring won't let go of the old entry: said.
        keyring.put(old, "from-before-the-rename");
        keyring.refuse_deletes(old, "locked");
        c.store.save("abc").unwrap();
        *c.slot() = Some("abc".into());
        assert!(c.linked());
        assert_eq!(c.sign_out(), Err(OLD_NAME_KEPT.to_string()));
        assert!(!c.linked(), "signed out all the same: the sign-in in use is gone");
        assert_eq!(keyring.holds(KEYRING_SERVICE), None);
        assert!(keyring.holds(old).is_some());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn with_no_keyring_answering_a_sign_in_kept_in_the_file_signs_out() {
        let keyring = std::sync::Arc::new(StandIn::default());
        let (dir, store) = store_with("sign-out-no-keyring", &keyring);
        keyring.refuse_writes(1);
        keyring.refuse_deletes(KEYRING_SERVICE, "down");
        let c = Client::new(store);
        assert_eq!(c.store.save("abc").unwrap(), "file");
        assert!(c.linked());
        // Signed out, and said: no keyring could be asked about an entry kept there before.
        assert_eq!(c.sign_out(), Err(NO_KEYRING_ANSWERED.to_string()));
        assert!(!c.linked());
        assert!(!dir.join(TOKEN_FILE).exists());
        assert!(!Client::new(reopened(&dir, &keyring)).linked());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_sign_out_no_keyring_answered_says_an_older_sign_in_kept_there_may_come_back() {
        let keyring = std::sync::Arc::new(StandIn::default());
        let (dir, store) = store_with("sign-out-keyring-gone", &keyring);
        // The keyring took a sign-in, then refused a later one, which went to the file.
        assert_eq!(store.save("old").unwrap(), "keyring");
        keyring.refuse_writes(1);
        assert_eq!(store.save("new").unwrap(), "file");
        let c = Client::new(reopened(&dir, &keyring));
        assert!(c.linked());
        // At the sign-out no keyring answers; at the next start it does again.
        keyring.refuse_deletes(KEYRING_SERVICE, "down");
        let out = c.sign_out();
        keyring.refused_deletes.lock().unwrap().clear();
        let next = Client::new(reopened(&dir, &keyring)).token();
        assert!(!(out.is_ok() && next.is_some()), "sign-out {out:?}, next start {next:?}: never a plain Ok over a sign-in that comes back");
        assert_eq!(out, Err(NO_KEYRING_ANSWERED.to_string()));
        assert!(!c.linked(), "signed out now: the sign-in in use is gone");
        // What the words say: the entry kept before is the one the next start finds.
        assert_eq!(next.as_deref(), Some("old"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn an_old_name_entry_the_keyring_refuses_is_still_said_first() {
        let old = crate::datamove::OLD_ID;
        let keyring = std::sync::Arc::new(StandIn::default());
        let (dir, store) = store_with("sign-out-old-name-first", &keyring);
        keyring.refuse_writes(1);
        let c = Client::new(store);
        assert_eq!(c.store.save("abc").unwrap(), "file");
        // The entry under the current name isn't answered for; the one under the old name refuses.
        keyring.put(old, "from-before-the-rename");
        keyring.refuse_deletes(KEYRING_SERVICE, "down");
        keyring.refuse_deletes(old, "locked");
        assert_eq!(c.sign_out(), Err(OLD_NAME_KEPT.to_string()));
        assert!(!c.linked());
        assert!(keyring.holds(old).is_some());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_keyring_that_refuses_while_the_sign_in_is_in_the_file_never_makes_a_sign_out_a_dead_end() {
        let keyring = std::sync::Arc::new(StandIn::default());
        let (dir, store) = store_with("sign-out-refused-file", &keyring);
        // The keyring took no write (locked, or nowhere to keep one): the sign-in is in the file.
        keyring.refuse_writes(1);
        let c = Client::new(store);
        assert_eq!(c.store.save("abc").unwrap(), "file");
        assert!(c.linked());
        // It refuses every delete too, holding nothing under either name.
        keyring.refuse_deletes(KEYRING_SERVICE, "locked");
        keyring.refuse_deletes(crate::datamove::OLD_ID, "locked");
        let out = c.sign_out();
        assert!(!c.linked(), "sign-out {out:?}: the sign-in in use was the file's, which goes");
        assert!(!dir.join(TOKEN_FILE).exists());
        assert_eq!(out, Err(KEYRING_REFUSED.to_string()));
        assert!(!Client::new(reopened(&dir, &keyring)).linked());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_keyring_that_refuses_while_the_sign_in_is_in_the_file_says_an_older_one_kept_there_may_come_back() {
        let keyring = std::sync::Arc::new(StandIn::default());
        let (dir, store) = store_with("sign-out-refused-older", &keyring);
        // The keyring took a sign-in, then refused a later one, which went to the file.
        assert_eq!(store.save("old").unwrap(), "keyring");
        keyring.refuse_writes(1);
        assert_eq!(store.save("new").unwrap(), "file");
        let c = Client::new(reopened(&dir, &keyring));
        assert!(c.linked());
        // At the sign-out the keyring is locked; at the next start it is open again.
        keyring.refuse_deletes(KEYRING_SERVICE, "locked");
        keyring.refuse_deletes(crate::datamove::OLD_ID, "locked");
        let out = c.sign_out();
        keyring.refused_deletes.lock().unwrap().clear();
        let next = Client::new(reopened(&dir, &keyring)).token();
        assert!(!c.linked(), "sign-out {out:?}: the sign-in in use was the file's, which goes");
        // What the words say: the entry kept before is the one the next start finds.
        assert_eq!(out, Err(KEYRING_REFUSED.to_string()));
        assert_eq!(next.as_deref(), Some("old"));
        std::fs::remove_dir_all(&dir).ok();
    }

    /// The keyring couldn't be read at start, then took a sign-in, then couldn't be read when the
    /// minute was up, nor let go at the sign-out (`how`): the sign-in in use is the keyring's all
    /// along, so the sign-out reads "Not signed out" and stays signed in.
    fn a_failed_keyring_read_never_moves_the_sign_in_in_use(how: &'static str) {
        let keyring = std::sync::Arc::new(StandIn::default());
        let (dir, store) = store_with(&format!("sign-out-read-refused-{how}"), &keyring);
        let c = Client::new(store);
        keyring.refuse_reads(Some(how));
        assert!(!c.linked(), "{how}: not read at start");
        // It comes up, and takes a sign-in.
        keyring.refuse_reads(None);
        c.keep("tok".into()).unwrap();
        assert_eq!(c.store.backing(), "keyring");
        // Not read again when the minute is up: the time of the last read is all that moves.
        keyring.refuse_reads(Some(how));
        {
            let mut loaded = c.loaded.lock().unwrap();
            if let Some((settled, at)) = *loaded {
                *loaded = Some((settled, at.checked_sub(Duration::from_secs(61)).unwrap()));
            }
        }
        assert!(c.linked());
        keyring.refuse_deletes(KEYRING_SERVICE, how);
        let out = c.sign_out();
        assert_eq!(out, Err(KEPT_IN_KEYRING.to_string()), "{how}: the keyring holds the sign-in in use and didn't let go");
        assert!(c.linked(), "{how}: still signed in now, as the next start would be");
        assert_eq!(c.store.backing(), "keyring", "{how}: a read that failed moved where the sign-in is taken to be");
        // The next start, with the keyring open: the same sign-in, as the words say.
        keyring.refuse_reads(None);
        keyring.refused_deletes.lock().unwrap().clear();
        assert_eq!(Client::new(reopened(&dir, &keyring)).token().as_deref(), Some("tok"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_locked_keyring_that_holds_the_sign_in_in_use_reads_not_signed_out_after_a_failed_read() {
        a_failed_keyring_read_never_moves_the_sign_in_in_use("locked");
    }

    #[test]
    fn a_keyring_not_answering_that_holds_the_sign_in_in_use_reads_not_signed_out_after_a_failed_read() {
        a_failed_keyring_read_never_moves_the_sign_in_in_use("down");
    }

    #[test]
    fn after_a_sign_out_no_reload_signs_in_again_within_the_running_session() {
        let keyring = std::sync::Arc::new(StandIn::default());
        let (dir, store) = store_with("sign-out-no-reload", &keyring);
        keyring.put(KEYRING_SERVICE, "old");
        let c = Client::new(store);
        // At start no keyring answered and there was no file: not settled, asked again within a
        // minute. Signed in meanwhile, kept in the file.
        *c.loaded.lock().unwrap() = Some((false, Instant::now()));
        keyring.refuse_writes(1);
        assert_eq!(c.store.save("new").unwrap(), "file");
        *c.slot() = Some("new".into());
        keyring.refuse_deletes(KEYRING_SERVICE, "down");
        assert_eq!(c.sign_out(), Err(NO_KEYRING_ANSWERED.to_string()));
        // The keyring comes up, and the minute passes.
        keyring.refused_deletes.lock().unwrap().clear();
        {
            let mut loaded = c.loaded.lock().unwrap();
            if let Some((settled, at)) = *loaded {
                *loaded = Some((settled, at.checked_sub(Duration::from_secs(61)).unwrap()));
            }
        }
        assert_eq!(c.token(), None, "signed out until the next start, as the words say");
        // The next start does find it, as the words say.
        assert_eq!(Client::new(reopened(&dir, &keyring)).token().as_deref(), Some("old"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(unix)]
    #[test]
    fn a_sign_in_file_that_cant_be_removed_is_said_and_stays_signed_in() {
        use std::os::unix::fs::PermissionsExt;
        let keyring = std::sync::Arc::new(StandIn::default());
        let (dir, store) = store_with("sign-out-stuck-file", &keyring);
        keyring.refuse_writes(1);
        let c = Client::new(store);
        assert_eq!(c.store.save("abc").unwrap(), "file");
        assert!(c.linked());
        // A folder MyOrbiter can no longer write to: the file can't be removed.
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o500)).unwrap();
        let out = c.sign_out();
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).unwrap();
        // As root the folder's mode doesn't hold the file back: then it is gone, and that is fine too.
        if dir.join(TOKEN_FILE).exists() {
            assert_eq!(out, Err(KEPT_IN_FILE.to_string()));
            assert!(c.linked());
            assert!(Client::new(reopened(&dir, &keyring)).linked());
        } else {
            assert_eq!(out, Ok(()));
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    /// A store on a folder already made, asking the same keyring: the next start.
    fn reopened(dir: &Path, keyring: &std::sync::Arc<StandIn>) -> TokenStore {
        let mut store = TokenStore::new(dir);
        store.keyring = Keyring::StandIn(keyring.clone());
        store
    }

    #[test]
    fn a_renewed_token_never_outlives_a_sign_out() {
        let dir = std::env::temp_dir().join(format!("myorbiter-renew-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let c = Client::offline_in(&dir);
        c.store.save("old").unwrap();
        *c.slot() = Some("old".into());
        c.renew("old", "new".into());
        assert_eq!(c.token().as_deref(), Some("new"));
        assert_eq!(c.store.load_checked().0.as_deref(), Some("new"));
        // Signed out while a request was still out: its renewal must not sign you back in.
        c.sign_out().unwrap();
        c.renew("new", "newer".into());
        assert!(!c.linked());
        assert_eq!(c.store.load_checked().0, None);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(unix)]
    #[test]
    fn the_fallback_token_file_is_private_and_whole() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("myorbiter-token-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("market-token");
        // An old file others could read: replaced by a private one, not rewritten in place.
        std::fs::write(&path, "stale").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
        crate::write_atomic(&path, b"secret", true).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "secret");
        assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1, "no temp file left behind");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn riven_searches_take_only_plain_slugs() {
        assert!(plain_slug("rubico_prime"));
        assert!(plain_slug("damage_vs_corpus"));
        assert!(!plain_slug("rubico&x=1"));
        assert!(plain_slug("base_damage_/_melee_damage"));
        assert!(plain_slug("dark_split_sword_(dual_swords)"), "the one weapon with brackets");
        assert_eq!(query_value("dark_split_sword_(dual_swords)"), "dark_split_sword_%28dual_swords%29");
        assert_eq!(query_value("base_damage_/_melee_damage"), "base_damage_%2F_melee_damage");
        assert!(!plain_slug("hek prime"));
        assert!(!plain_slug("../me"));
        assert!(!plain_slug(""));
    }

    #[test]
    fn reads_tokens_from_either_scheme() {
        assert_eq!(token_from_header("JWT abc").as_deref(), Some("abc"));
        assert_eq!(token_from_header("Bearer xyz").as_deref(), Some("xyz"));
        assert_eq!(token_from_header("JWT"), None);
    }

    #[test]
    fn spots_the_per_trade_rejection() {
        let real = r#"400 {"apiVersion":"0.25.0","data":null,"error":{"inputs":{"perTrade":"app.field.required"}}}"#;
        assert!(needs_per_trade(real));
        assert!(!needs_per_trade(r#"400 {"error":{"inputs":{"platinum":"app.field.required"}}}"#));
        let sculpture = r#"warframe.market rejected the request: 400 {"apiVersion":"0.25.0","data":null,"error":{"inputs":{"amberStars":"app.field.required","cyanStars":"app.field.required"}}}"#;
        assert!(needs_stars(sculpture));
        assert!(!needs_stars(r#"400 {"error":{"inputs":{"platinum":"app.field.required"}}}"#));
    }

    #[test]
    fn a_sculpture_gets_every_field_it_asks_for() {
        let both = r#"400 {"error":{"inputs":{"perTrade":"app.field.required","amberStars":"app.field.required","cyanStars":"app.field.required"}}}"#;
        let mut body = serde_json::json!({ "itemId": "x", "platinum": 5 });
        assert!(fill_required(&mut body, both));
        assert_eq!((body["perTrade"].as_u64(), body["amberStars"].as_u64(), body["cyanStars"].as_u64()), (Some(1), Some(0), Some(0)));
        // Asked again for what it already has: nothing new, so the rejection stands.
        assert!(!fill_required(&mut body, both));
        // One after the other also ends with both.
        let mut body = serde_json::json!({ "itemId": "x" });
        assert!(fill_required(&mut body, r#"400 {"error":{"inputs":{"perTrade":"app.field.required"}}}"#));
        assert!(fill_required(&mut body, r#"400 {"error":{"inputs":{"amberStars":"app.field.required","cyanStars":"app.field.required"}}}"#));
        assert!(body["perTrade"].is_number() && body["amberStars"].is_number());
        assert!(!fill_required(&mut body, r#"400 {"error":{"inputs":{"platinum":"app.field.required"}}}"#));
    }

    #[test]
    fn order_ids_and_slugs_are_checked() {
        assert!(valid_id("eeeeeeeeeeeeeeeeeeeeeeee").is_ok());
        assert!(valid_id("../me").is_err());
        let c = Client::offline();
        assert!(matches!(c.order_book("a/b"), Err(MarketError::Rejected(_))));
        assert!(matches!(c.my_orders(), Err(MarketError::NotLinked)));
    }

    /// ureq writes a header it can't send into its error whole, so a token with such a character in
    /// it must never get as far as a request.
    #[test]
    fn a_token_with_a_character_none_has_is_refused_without_repeating_it() {
        let asked = std::rc::Rc::new(std::cell::Cell::new(0));
        let count = asked.clone();
        STAND_IN_SEND.with(|s| {
            *s.borrow_mut() = Some(Box::new(move |_| {
                count.set(count.get() + 1);
                Err(MarketError::Unauthorized)
            }))
        });
        let client = Client::offline();
        for odd in ["\u{a0}", "\u{2026}", "\u{200b}", " ", "\n", "\r\n", "\t", "\0", "\"", ":", "=", "é", "/"] {
            for token in [format!("EXAMPLEFIRST{odd}EXAMPLESECOND"), format!("Bearer EXAMPLEFIRST{odd}EXAMPLESECOND"), format!("JWT EXAMPLEFIRST.x{odd}EXAMPLESECOND")] {
                let e = client.use_token(&token).unwrap_err();
                let text = e.to_string();
                assert!(!text.contains("EXAMPLE"), "{odd:?}: {text}");
                assert_eq!(text, "warframe.market rejected the request: that token holds a character no sign-in token has; copy the whole token again", "{odd:?}");
            }
        }
        assert_eq!(asked.get(), 0, "refused before a request is built");
        // One written as they are, with blanks or its scheme around it, is still asked about.
        for token in ["eyJFWEFNUExF.eyJFWEFNUExF.a-b_C9", " JWT eyJFWEFNUExF.eyJFWEFNUExF.a-b_C9\n", "Bearer eyJFWEFNUExF.eyJFWEFNUExF.a-b_C9"] {
            assert!(matches!(client.use_token(token), Err(MarketError::Unauthorized)), "{token:?}");
        }
        assert_eq!(asked.get(), 3);
        assert!(!client.linked(), "nothing kept");
        STAND_IN_SEND.with(|s| *s.borrow_mut() = None);
    }

    #[test]
    fn parses_a_real_order_book_entry() {
        let v: Vec<BookOrder> = serde_json::from_str(r#"[{"id":"bbbbbbbbbbbbbbbbbbbbbbbb","type":"sell","platinum":615,"quantity":1,"perTrade":1,"rank":3,"visible":true,"createdAt":"2023-06-14T11:42:57Z","updatedAt":"2026-10-08T16:27:04Z","itemId":"566751295dcbc186f0536bd1","user":{"id":"aaaaaaaaaaaaaaaaaaaaaaaa","ingameName":"Seller1","slug":"seller1","reputation":15,"platform":"pc","crossplay":true,"locale":"en","status":"ingame","activity":{"type":"UNKNOWN","details":"unknown"},"lastSeen":"2026-10-19T22:03:41Z"}}]"#).unwrap();
        assert_eq!(v[0].rank, Some(3));
        assert_eq!(v[0].user.status.as_deref(), Some("ingame"));
    }

    /// What Rust checks last before an order is sent (audit A12, finding 6).
    #[test]
    fn the_pages_json_for_a_new_order_is_read_as_sent() {
        // As backend.ts's `market.create` sends it.
        let buy: NewOrder = serde_json::from_value(serde_json::json!({ "itemId": "5dbe9b097ea27b0ffe3ca26c", "platinum": 7, "quantity": 2, "rank": 0, "subtype": null, "type": "buy" })).unwrap();
        assert_eq!(buy.kind.as_deref(), Some("buy"), "a buy order");
        assert_eq!((buy.item_id.as_str(), buy.platinum, buy.quantity, buy.rank, buy.visible), ("5dbe9b097ea27b0ffe3ca26c", 7, 2, Some(0), true));
        let sell: NewOrder = serde_json::from_value(serde_json::json!({ "itemId": "5dbe9b097ea27b0ffe3ca26c", "platinum": 7, "quantity": 1, "visible": true })).unwrap();
        assert_eq!(sell.kind, None, "no type: a sell order (create sends \"sell\")");
        let typed: NewOrder = serde_json::from_value(serde_json::json!({ "itemId": "5dbe9b097ea27b0ffe3ca26c", "platinum": 7, "quantity": 1, "type": "sell" })).unwrap();
        assert_eq!(typed.kind.as_deref(), Some("sell"));
    }

    /// Refused before any request: the client is signed out (no token, the keyring never asked),
    /// so a call that got past the check would end in "Not signed in" before anything was sent;
    /// the range's own refusal shows the check came first. Nothing can reach warframe.market here.
    #[test]
    fn create_and_update_refuse_a_price_or_quantity_out_of_range_before_any_request() {
        let client = Client::offline();
        assert!(!client.linked());
        let order = |platinum: u32, quantity: u32| NewOrder { item_id: "5dbe9b097ea27b0ffe3ca26c".into(), platinum, quantity, rank: None, subtype: None, visible: true, kind: None };
        for (platinum, quantity) in [(0, 1), (900_001, 1), (7, 0), (7, 10_000)] {
            let e = client.create(&order(platinum, quantity), "pc").unwrap_err();
            assert!(matches!(&e, MarketError::Rejected(why) if why == "price or quantity out of range"), "{platinum}p × {quantity}: {e}");
        }
        // The ends of the range pass the check (and then stop at the sign-in, sending nothing).
        for (platinum, quantity) in [(1, 1), (900_000, 9_999)] {
            assert!(matches!(client.create(&order(platinum, quantity), "pc"), Err(MarketError::NotLinked)), "{platinum}p × {quantity}");
        }
        let change = |platinum: Option<u32>, quantity: Option<u32>| OrderChange { platinum, quantity, visible: None };
        for p in [0, 900_001] {
            let e = client.update("666666666666666666666666", &change(Some(p), None), "pc").unwrap_err();
            assert!(matches!(&e, MarketError::Rejected(why) if why == "price out of range"), "{p}p: {e}");
        }
        for q in [0, 10_000] {
            let e = client.update("666666666666666666666666", &change(None, Some(q)), "pc").unwrap_err();
            assert!(matches!(&e, MarketError::Rejected(why) if why == "quantity out of range"), "× {q}: {e}");
        }
        assert!(matches!(client.update("666666666666666666666666", &change(Some(900_000), Some(9_999)), "pc"), Err(MarketError::NotLinked)));
    }

    /// Hits the network: `cargo test -p myorbiter -- --ignored`.
    #[test]
    #[ignore]
    fn fetches_a_live_order_book() {
        let c = Client::offline();
        let book = c.order_book("serration").expect("book");
        assert!(book.iter().any(|o| o.kind == "sell"));
    }
}

/// Fuzzing warframe.market's answers: random JSON, and real shapes with fields swapped for
/// junk, through every parser. Never a panic; a closed order (a sale MyOrbiter would import) only
/// with a real id, item, quantity and price.
#[cfg(test)]
mod fuzz {
    use super::*;
    use serde_json::json;

    struct Rng(u64);
    impl Rng {
        fn next(&mut self) -> u64 {
            self.0 ^= self.0 >> 12;
            self.0 ^= self.0 << 25;
            self.0 ^= self.0 >> 27;
            self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
        }
        fn below(&mut self, n: usize) -> usize {
            (self.next() % n.max(1) as u64) as usize
        }
    }

    fn junk(r: &mut Rng, depth: u32) -> Value {
        match r.below(if depth > 2 { 6 } else { 9 }) {
            0 => Value::Null,
            1 => json!(r.below(2) == 0),
            2 => json!([-1i64, 0, 1, 7, i64::MAX, i64::MIN][r.below(6)]),
            3 => json!([u64::MAX, 4_294_967_297u64, 1u64 << 40][r.below(3)]),
            4 => json!([0.5, -3.5, 1e308, -1e308, 1e-300][r.below(5)]),
            5 => json!(["", "x", "2026-10-27T09:00:00+00:00", "aaaaaaaaaaaaaaaaaaaaaaaa", "\u{202E}", "1e9", "-1"][r.below(7)]),
            6 => Value::Array((0..r.below(4)).map(|_| junk(r, depth + 1)).collect()),
            _ => {
                let keys = ["payload", "data", "closed_orders", "statistics_closed", "90days", "chats", "own_review", "item", "id", "quantity", "platinum", "messages"];
                Value::Object((0..r.below(5)).map(|_| (keys[r.below(keys.len())].to_string(), junk(r, depth + 1))).collect())
            }
        }
    }

    /// A real-looking answer with some of its fields swapped for junk.
    fn shaped(r: &mut Rng) -> Value {
        let mut v = json!({"payload": {
            "closed_orders": [{"id": "c1", "order_type": "sell", "quantity": 2, "platinum": 15, "mod_rank": 0, "closed_date": "2026-10-27T09:00:00+00:00", "item": {"url_name": "khra", "en": {"item_name": "Khra"}}}],
            "statistics_closed": {"90days": [{"datetime": "2026-10-27T00:00:00+00:00", "median": 9, "volume": 30, "min_price": 5, "max_price": 12, "mod_rank": 0}]},
            "chats": [{"id": "c1", "chat_name": "Tenno_Alpha", "unread_count": 1, "last_update": "2026-10-27T09:00:00+00:00", "messages": [{"send_date": "x", "raw_message": "hi"}]}],
            "own_review": {"review_type": 1}
        }, "data": {"id": "u1", "ingame_name": "ExamplePlayer", "slug": "exampleplayer"}});
        let spots = [
            "/payload/closed_orders/0/quantity",
            "/payload/closed_orders/0/platinum",
            "/payload/closed_orders/0/mod_rank",
            "/payload/statistics_closed/90days/0/volume",
            "/payload/chats/0/messages",
            "/data",
        ];
        for _ in 0..r.below(6) {
            let at = spots[r.below(spots.len())];
            let j = junk(r, 0);
            if let Some(spot) = v.pointer_mut(at) {
                *spot = j;
            }
        }
        v
    }

    #[test]
    fn random_answers_never_panic_and_never_make_a_wrong_sale() {
        for seed in 0..3000u64 {
            let mut r = Rng(0x5EED_0000 + seed * 7919);
            let v = if r.below(2) == 0 { junk(&mut r, 0) } else { shaped(&mut r) };
            for o in parse_closed_orders(&v) {
                assert!(!o.id.is_empty() && !o.slug.is_empty(), "seed {seed}: {o:?}");
                assert!((1..=10_000).contains(&o.quantity), "seed {seed}: quantity {}", o.quantity);
                assert!(o.platinum.is_finite() && o.platinum > 0.0, "seed {seed}: platinum {}", o.platinum);
                assert!(o.rank.map_or(true, |x| x <= 30), "seed {seed}: rank {:?}", o.rank);
            }
            let _ = parse_history(&v);
            let _ = parse_chats(&v);
            let _ = own_review_type(&v);
            let _ = profile_of(v.clone());
            let _ = check_auction(&v);
            let text = v.to_string();
            let _ = forbidden_means_signed_out(&text);
            let _ = needs_per_trade(&text);
            let _ = needs_stars(&text);
            let _ = token_from_header(&text);
            if let Some(s) = user_slug(&text) {
                assert!(s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '_' | '-' | '.')), "seed {seed}: slug {s}");
            }
        }
    }
}

#[cfg(test)]
mod slug_tests {
    use super::user_slug;

    #[test]
    fn a_name_of_dots_is_no_name() {
        for bad in [".", "..", "...", ".hidden", "-x", "_x", "a/b", "a b", ""] {
            assert_eq!(user_slug(bad), None, "{bad:?}");
        }
        assert_eq!(user_slug("Tenno_Alpha"), Some("tenno_alpha".into()));
        assert_eq!(user_slug("x.y-z"), Some("x.y-z".into()));
    }
}

/// Answers of another shape than the one asked for: none of them costs a good copy or reads as
/// "nothing". Nothing here is sent anywhere: the replies are given to the functions that read them.
#[cfg(test)]
mod odd_answers {
    use super::*;
    use serde_json::json;

    /// A folder of its own for one test, empty.
    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("myorbiter-odd-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn an_answer_without_the_item_list_gives_the_good_copy_on_disk() {
        let dir = scratch("items");
        let path = dir.join("market-items.json");
        let good = json!([{ "id": "i1", "slug": "thing_prime_set", "name": "Thing Prime Set", "thumb": null }]);
        std::fs::write(&path, serde_json::to_vec(&good).unwrap()).unwrap();
        for odd in [json!({ "data": null }), json!({}), json!({ "data": [] }), json!({ "data": { "items": [] } })] {
            assert_eq!(items_from(&path, Ok(odd.clone())).unwrap(), good, "{odd}");
        }
        assert_eq!(copy_on_disk(&path).unwrap(), good, "and the copy stays");
        // With no copy on disk, an answer without the list is an error, not an empty list.
        std::fs::remove_file(&path).unwrap();
        assert!(matches!(items_from(&path, Ok(json!({ "data": null }))), Err(MarketError::Unexpected(_))));
        // A list is read and kept.
        let reply = json!({ "data": [{ "id": "i2", "slug": "x_prime_set", "i18n": { "en": { "name": "X Prime Set", "thumb": "items/images/en/thumbs/x.png" } } }] });
        let read = items_from(&path, Ok(reply)).unwrap();
        assert_eq!((read[0]["slug"].as_str(), read[0]["thumb"].as_str()), (Some("x_prime_set"), Some("wfm.x.png")));
        assert_eq!(copy_on_disk(&path).unwrap(), read);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_riven_lists_are_kept_and_used_only_whole() {
        let dir = scratch("rivens");
        let path = dir.join("market-rivens.json");
        let weapon = json!({ "slug": "braton", "gameRef": "/Lotus/Weapons/Braton", "i18n": { "en": { "name": "Braton" } } });
        let stat = json!({ "slug": "damage", "gameRef": "WeaponDamageAmountMod", "i18n": { "en": { "name": "Damage" } } });
        // Weapons and no attributes: not kept, and with nothing on disk an error.
        assert!(matches!(rivens_from(&path, Ok((json!({ "data": [weapon] }), json!({ "data": null })))), Err(MarketError::Unexpected(_))));
        assert!(copy_on_disk(&path).is_none(), "half a copy isn't kept");
        assert!(rivens_from(&path, Ok((json!({}), json!({ "data": [stat] })))).is_err(), "nor the other half");
        assert!(copy_on_disk(&path).is_none());
        // Both: kept, and an odd answer after it gives that copy.
        let whole = rivens_from(&path, Ok((json!({ "data": [weapon] }), json!({ "data": [stat] })))).unwrap();
        assert_eq!(copy_on_disk(&path).unwrap(), whole);
        assert_eq!(rivens_from(&path, Ok((json!({ "data": [weapon] }), json!({})))).unwrap(), whole);
        assert_eq!(copy_on_disk(&path).unwrap(), whole, "the whole copy stays");
        // A fresh copy on disk is used only when it has both lists (one kept before this check).
        std::fs::write(&path, br#"{"weapons":[{"slug":"braton"}],"attributes":[]}"#).unwrap();
        assert_eq!(fresh_rivens(&path), None, "half a copy is fetched again");
        std::fs::write(&path, br#"{"weapons":[{"slug":"braton"}]}"#).unwrap();
        assert_eq!(fresh_rivens(&path), None);
        std::fs::write(&path, serde_json::to_vec(&whole).unwrap()).unwrap();
        assert_eq!(fresh_rivens(&path), Some(whole));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_statistics_answer_without_the_history_is_an_error_not_an_empty_history() {
        assert!(matches!(parse_history(&json!({})), Err(MarketError::Unexpected(_))));
        assert!(matches!(parse_history(&json!({ "payload": { "statistics_closed": {} } })), Err(MarketError::Unexpected(_))));
        assert!(matches!(parse_history(&json!({ "payload": { "statistics_closed": { "90days": null } } })), Err(MarketError::Unexpected(_))));
        // A history with no days is one: nothing sold in 90 days.
        assert_eq!(parse_history(&json!({ "payload": { "statistics_closed": { "90days": [] } } })).unwrap(), vec![]);
    }

    #[test]
    fn an_answer_over_the_limit_is_unexpected_and_the_list_on_disk_is_used() {
        use std::io::Read;
        // JSON after as many spaces as it takes: as large as wanted, read in memory.
        let padded = |size: u64| std::io::repeat(b' ').take(size - 2).chain(&b"[]"[..]);
        assert!(matches!(json_body(padded(crate::MAX_BODY)), Ok(v) if v == json!([])), "up to the limit, read");
        assert!(matches!(json_body(padded(crate::MAX_BODY + 1)), Err(MarketError::Unexpected(_))), "over it, not");
        // Read from a server on this machine, as get_json reads the item list.
        let addr = crate::test_http::serve_padded(crate::MAX_BODY as usize + 2);
        let fetched = get_json(&format!("{addr}/v2/items"), 30);
        assert!(matches!(fetched, Err(MarketError::Unexpected(_))), "{fetched:?}");
        let dir = scratch("items-over-limit");
        let path = dir.join("market-items.json");
        let good = json!([{ "id": "i1", "slug": "thing_prime_set", "name": "Thing Prime Set", "thumb": null }]);
        std::fs::write(&path, serde_json::to_vec(&good).unwrap()).unwrap();
        assert_eq!(items_from(&path, fetched).unwrap(), good);
        let _ = std::fs::remove_dir_all(dir);
    }

    fn book_row(id: &str) -> Value {
        json!({ "id": id, "type": "sell", "platinum": 12, "quantity": 2, "rank": null, "visible": true,
                "user": { "id": "aaaaaaaaaaaaaaaaaaaaaaaa", "ingameName": "ExampleSeller", "status": "ingame", "platform": "pc", "crossplay": true } })
    }

    /// What `my_orders` and `order_book` make of a list: read whole or not at all, as on main. A
    /// shorter list would read as listings gone (an approval ended, a sale "not listed", a second
    /// listing planned) or as a book without its cheapest seller (a price moved without a click).
    #[test]
    fn an_order_list_with_a_row_that_cant_be_read_is_an_error_not_a_shorter_list() {
        let mut null_quantity = book_row("cccccccccccccccccccccccc");
        null_quantity["quantity"] = Value::Null;
        let mut fraction = book_row("dddddddddddddddddddddddd");
        fraction["platinum"] = json!(12.5);
        let mut no_user = book_row("eeeeeeeeeeeeeeeeeeeeeeee");
        no_user.as_object_mut().unwrap().remove("user");
        let book = |rows: Vec<Value>| order_rows::<BookOrder>(&json!({ "data": rows }), "an order book");
        let why = |r: Result<Vec<BookOrder>, MarketError>| match r {
            Err(MarketError::Unexpected(why)) => why,
            other => panic!("not an answer of another shape: {other:?}"),
        };
        // An item's order book with one row that can't be read, then with none that can.
        assert_eq!(why(book(vec![book_row("bbbbbbbbbbbbbbbbbbbbbbbb"), book_row("ffffffffffffffffffffffff"), null_quantity.clone()])), "1 of the 3 rows of an order book couldn't be read");
        assert_eq!(why(book(vec![null_quantity, fraction, no_user])), "none of the 3 rows of an order book could be read");
        let whole = book(vec![book_row("bbbbbbbbbbbbbbbbbbbbbbbb"), book_row("ffffffffffffffffffffffff")]).unwrap();
        assert_eq!(whole.len(), 2, "a list read whole is the list");

        // The player's own orders, the same.
        let own = |id: &str, quantity: Value| json!({ "id": id, "itemId": "5dbe9b097ea27b0ffe3ca26c", "type": "sell", "platinum": 7, "quantity": quantity, "visible": true });
        let mine = |rows: Vec<Value>| order_rows::<Order>(&json!({ "data": rows }), "your orders");
        let e = mine(vec![own("111111111111111111111111", json!(1)), own("222222222222222222222222", Value::Null)]).unwrap_err();
        assert!(matches!(&e, MarketError::Unexpected(why) if why == "1 of the 2 rows of your orders couldn't be read"), "{e}");
        let e = mine(vec![own("222222222222222222222222", Value::Null)]).unwrap_err();
        assert!(matches!(&e, MarketError::Unexpected(why) if why == "none of the 1 rows of your orders could be read"), "{e}");
        // The error counts rows and quotes nothing from one: no id, no name, no value.
        for word in ["222222222222222222222222", "5dbe9b097ea27b0ffe3ca26c", "ExampleSeller", "null", "12.5"] {
            assert!(!e.to_string().contains(word) && !why(book(vec![book_row("bbbbbbbbbbbbbbbbbbbbbbbb"), book_row("cccccccccccccccccccccccc"), json!({ "user": { "ingameName": "ExampleSeller" }, "platinum": 12.5 })])).contains(word), "{word}");
        }
        assert_eq!(mine(vec![own("111111111111111111111111", json!(1))]).unwrap().len(), 1);
        // An empty list is a list (no orders); a reply with no list at all is not "no orders".
        assert_eq!(mine(vec![]).unwrap().len(), 0, "an empty list is one");
        assert!(matches!(order_rows::<Order>(&json!({ "data": null }), "your orders"), Err(MarketError::Unexpected(_))));
        assert!(matches!(order_rows::<BookOrder>(&json!({}), "an order book"), Err(MarketError::Unexpected(_))));
    }

    #[test]
    fn a_listing_that_was_created_comes_back_as_made_when_its_reply_is_odd() {
        let new = NewOrder { item_id: "5dbe9b097ea27b0ffe3ca26c".into(), platinum: 15, quantity: 3, rank: Some(0), subtype: None, visible: true, kind: None };
        // The reply as the site sends it.
        let reply = json!({ "data": { "id": "333333333333333333333333", "itemId": "5dbe9b097ea27b0ffe3ca26c", "type": "sell", "platinum": 15, "quantity": 3, "rank": 0, "visible": true } });
        let o = made_order(&reply, &new, "sell").unwrap();
        assert_eq!((o.id.as_str(), o.platinum, o.quantity), ("333333333333333333333333", 15, 3));
        // A reply with the id and a field that doesn't parse: the listing exists, taken as sent.
        let odd = json!({ "data": { "id": "444444444444444444444444", "itemId": "5dbe9b097ea27b0ffe3ca26c", "type": "sell", "platinum": 15.0001, "quantity": null } });
        let o = made_order(&odd, &new, "sell").expect("the listing that was made, not an error");
        assert_eq!((o.id.as_str(), o.item_id.as_str(), o.kind.as_str()), ("444444444444444444444444", "5dbe9b097ea27b0ffe3ca26c", "sell"));
        assert_eq!((o.platinum, o.quantity, o.rank, o.visible), (15, 3, Some(0), true));
        let buy = NewOrder { kind: Some("buy".into()), ..new.clone() };
        assert_eq!(made_order(&json!({ "data": { "id": "555555555555555555555555" } }), &buy, "buy").unwrap().kind, "buy");
        // No id to be had (or one no later call could use): an error, as before.
        assert!(matches!(made_order(&json!({ "data": { "platinum": 15 } }), &new, "sell"), Err(MarketError::Unexpected(_))));
        assert!(matches!(made_order(&json!({ "data": { "id": "../x" } }), &new, "sell"), Err(MarketError::Unexpected(_))));
        assert!(matches!(made_order(&Value::Null, &new, "sell"), Err(MarketError::Unexpected(_))));
    }
}
