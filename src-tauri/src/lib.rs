use serde_json::Value;
use std::fs;
mod applog;
mod bridge;
mod companion;
mod desktop;
mod feed;
mod folder;
mod link;
mod presence;
mod images;
mod market;
mod fissures;
mod noxsframe;
mod recipes;
mod relicdata;
mod tablecache;
mod updates;
mod rendering;
mod timing;
mod datamove;

use myorbiter_data::ee_log::{find_ee_log_passing_over, LogFollower, MissionState};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, UNIX_EPOCH};
use tauri::{Emitter, Manager};

const WORLDSTATE: &str = "https://api.warframestat.us/pc";
/// MyOrbiter's home: named in `user_agent()`, so the sites it reads know where to find out more
/// (Nox's Frame is told MyOrbiter's name its own way, noxsframe.rs; a new install's first read of
/// a channel's file, and a following install's read of the more stable channels' files, go under
/// the updater's name, updates.rs `first_read`).
pub(crate) const REPO_URL: &str = "https://github.com/ShezissSnake/myorbiter";

/// The version this build carries, set once at start from Tauri's package info. A release build
/// gets its version (0.2.<n>) through Tauri's config at build time, which `CARGO_PKG_VERSION`
/// (Cargo.toml's 0.1.0) never sees; that one is only the fallback, for tests.
static VERSION: OnceLock<String> = OnceLock::new();

pub(crate) fn set_version(version: String) {
    let _ = VERSION.set(version);
}

pub(crate) fn version() -> &'static str {
    VERSION.get().map_or(env!("CARGO_PKG_VERSION"), String::as_str)
}

/// Who's asking, and where to find out more: `MyOrbiter/<version> (+<REPO_URL>)`, on MyOrbiter's
/// requests (warframe.market's rules ask for exactly this). Nox's Frame's carry MyOrbiter's name
/// in a form of its own (noxsframe.rs); the one request under another program's name is a new
/// install's first read of a channel's file, or a following install's read of a more stable
/// channel's, under the updater's, so that an update check sends no MyOrbiter version
/// (updates.rs, `first_read`).
pub(crate) fn user_agent() -> String {
    user_agent_for(version())
}

fn user_agent_for(version: &str) -> String {
    format!("MyOrbiter/{version} (+{REPO_URL})")
}

/// TennoScope's data folder: the one from Settings, or where TennoScope keeps it. A folder from
/// Settings must be a full path without `..` (MyOrbiter only reads TennoScope's own files in it).
fn data_dir(dir: Option<String>) -> Result<PathBuf, String> {
    match dir.filter(|d| !d.trim().is_empty()) {
        Some(d) => checked_path(&d),
        None => myorbiter_data::default_tennoscope_dir().ok_or_else(|| "The system doesn't say where programs keep their data (APPDATA, or HOME on Linux), so TennoScope's folder cannot be found".to_string()),
    }
}

/// A path the page sent: full, and without `..`.
fn checked_path(p: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(p.trim());
    if !path.is_absolute() || path.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
        return Err(format!("{}: give a full path", path.display()));
    }
    if !local_path(&path) {
        return Err(format!("{}: give a folder on this computer (a drive letter), not a network one", path.display()));
    }
    Ok(path)
}

/// On this computer: on Windows, a path that starts with a drive letter (`C:\…`, `\\?\C:\…`).
/// A network one (`\\host\share\…`) would have Windows connect to that host, sign-in and all,
/// just to look at it; MyOrbiter's folders, TennoScope's and the game's are all on a drive.
pub(crate) fn local_path(path: &std::path::Path) -> bool {
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};
        return matches!(path.components().next(), Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_)));
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        true
    }
}

/// Warframe's log from Settings: a full path to a file named EE.log (any case), which is all MyOrbiter
/// reads there (and EE.cfg beside it). None: find it in the Steam libraries.
fn ee_log_from(path: Option<String>) -> Result<Option<PathBuf>, String> {
    let Some(p) = path.filter(|p| !p.trim().is_empty()) else { return Ok(None) };
    let path = checked_path(&p)?;
    if !path.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.eq_ignore_ascii_case("EE.log")) {
        return Err(format!("{}: Warframe's log is a file named EE.log", path.display()));
    }
    Ok(Some(path))
}

/// Linux's Yama setting for one program reading another's memory (`/proc/sys/kernel/yama/ptrace_scope`):
/// above 0, TennoScope can't read the game (it isn't the game's parent). None without Yama, or
/// off Linux.
#[tauri::command]
fn ptrace_scope() -> Option<u8> {
    #[cfg(target_os = "linux")]
    {
        std::fs::read_to_string("/proc/sys/kernel/yama/ptrace_scope").ok()?.trim().parse().ok()
    }
    #[cfg(not(target_os = "linux"))]
    {
        None
    }
}

/// Which platform's warframe.market to use (Settings → Platform).
#[tauri::command]
fn market_platform(platform: String) -> Result<(), String> {
    market::set_platform(&platform)
}

#[tauri::command]
fn default_data_dir() -> Option<String> {
    myorbiter_data::default_tennoscope_dir().map(|p| p.display().to_string())
}

/// Reads TennoScope's database (read-only) and prices, with the revision of its catalog files: the
/// part of the data that changes on every reload (about 1 MB of JSON). Off the UI thread.
#[tauri::command]
async fn load_collection(dir: Option<String>) -> Result<myorbiter_data::Collection, String> {
    let dir = data_dir(dir)?;
    tauri::async_runtime::spawn_blocking(move || {
        let read = myorbiter_data::load_collection_with(&dir, relics_fallback().as_deref());
        log_pickup(&read);
        read
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

/// MyOrbiter's relic tables as it hands them to TennoScope (bridge.rs): what the relic pages read
/// when TennoScope hasn't written a relic table of its own, as it doesn't while it has these.
fn relics_fallback() -> Option<PathBuf> {
    bridge::runtime_dir().map(|d| d.join(bridge::RELICS_FILE))
}

/// The last pick-up's line, so the log has one per change, not one per reload of the same read.
static LAST_PICKUP: Mutex<String> = Mutex::new(String::new());

/// What a pick-up of TennoScope's data took in, or why it took nothing, in MyOrbiter's log.
fn log_pickup(read: &Result<myorbiter_data::Collection, myorbiter_data::DataError>) {
    let (warn, line) = pickup_line(read);
    let mut last = LAST_PICKUP.lock().unwrap_or_else(|e| e.into_inner());
    if *last == line {
        return;
    }
    if warn {
        log::warn!(target: "myorbiter::inventory", "{line}");
    } else {
        log::info!(target: "myorbiter::inventory", "{line}");
    }
    *last = line;
}

/// The line `log_pickup` writes, and whether it's a warning: a file that isn't there yet is a
/// start that hasn't got that far; a file that can't be read is something wrong.
fn pickup_line(read: &Result<myorbiter_data::Collection, myorbiter_data::DataError>) -> (bool, String) {
    use myorbiter_data::DataError as E;
    match read {
        Ok(c) if c.inventory.is_empty() && c.observed_at.is_none() => (false, "TennoScope's data is there, with no inventory read yet".into()),
        Ok(c) => (
            false,
            format!(
                "picked up TennoScope's inventory: {} entries, read {}",
                c.inventory.len(),
                c.observed_at.map_or_else(|| "at an unknown time".to_string(), |t| applog::stamp(t.max(0) as u64))
            ),
        ),
        Err(e @ (E::MissingDir(_) | E::MissingFile(_))) => (false, format!("no inventory picked up: {e}")),
        Err(e) => (true, format!("no inventory picked up: {e}")),
    }
}

/// The slimmed item catalog and relic table (about 6 MB of JSON, from ~80 MB of files), which the
/// page asks for only when `load_collection`'s `catalog_rev` differs from the one it holds.
#[tauri::command]
async fn load_catalogs(dir: Option<String>) -> Result<myorbiter_data::Catalogs, String> {
    let dir = data_dir(dir)?;
    tauri::async_runtime::spawn_blocking(move || myorbiter_data::load_catalogs_with(&dir, relics_fallback().as_deref()))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

/// Last change to TennoScope's database (or its catalogs), so the window can reload when it
/// re-reads the game. Off the main thread, like every command that touches the disk.
#[tauri::command(async)]
fn data_stamp(dir: Option<String>) -> Result<u64, String> {
    let dir = data_dir(dir)?;
    let stamp = |name: &str| {
        fs::metadata(dir.join(name))
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            // Milliseconds: two writes in the same second are two changes (the page only
            // compares stamps for equality).
            .map_or(0, |d| d.as_millis() as u64)
    };
    Ok(stamp("tennoscope.sqlite3")
        .max(stamp("tennoscope.sqlite3-wal"))
        .max(stamp("collection-prices.json"))
        .max(stamp("catalog/catalog-generation.json"))
        .max(stamp("catalog/relic-generation.json"))
        // MyOrbiter's own relic tables stand in for TennoScope's (`relics_fallback`): new ones are a change too.
        .max(relics_fallback().and_then(|f| fs::metadata(f).and_then(|m| m.modified()).ok()).and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64)))
}

/// One HTTP client for the whole app: connections (and TLS sessions) are kept and reused, and
/// the system's certificates are loaded once instead of on every request. Goes the way the
/// sockets go (`presence::route`: the proxy set in the environment at startup, NO_PROXY unread);
/// tests, which only talk to this machine, go straight. Only `request` uses it, so no request
/// leaves without the User-Agent: MyOrbiter's, or, for a new install's first read of a channel's
/// file or a following install's read of a more stable channel's, the updater's in its place
/// (updates.rs, `first_read`), so an update check sends no MyOrbiter version.
///
/// Redirects are followed only where `REDIRECTS_FOLLOWED` names them: following any other would
/// send the request (and its User-Agent) to whatever host the answer names. A redirect not
/// followed comes back as an error with its status (`redirect_policy`), as a 404 would, so no
/// caller takes its empty body for the answer.
fn http_agent() -> ureq::Agent {
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    AGENT.get_or_init(|| agent_for(&if cfg!(test) { presence::Route::Direct } else { presence::route() })).clone()
}

/// The agent for `route`: through the HTTP proxy it names, straight, or, for a proxy set that
/// can't be used, refusing every request before anything is looked up or sent, with the reason.
/// ureq's own reading of the environment stays off, so the agent and the sockets can't differ.
fn agent_for(route: &presence::Route) -> ureq::Agent {
    let mut agent = ureq::AgentBuilder::new().try_proxy_from_env(false).redirects(0);
    match route {
        presence::Route::Direct => {}
        presence::Route::Http { host, port, login } => {
            let login = login.as_ref().map(|l| format!("{l}@")).unwrap_or_default();
            match ureq::Proxy::new(format!("http://{login}{host}:{port}")) {
                Ok(proxy) => agent = agent.proxy(proxy),
                // `route_from` only gives addresses ureq reads; never straight all the same.
                Err(_) => agent = agent.middleware(refuse("the proxy set couldn't be read, so MyOrbiter sends nothing except its update check".into())),
            }
        }
        presence::Route::Unusable(why) => agent = agent.middleware(refuse(why.clone())),
    }
    agent.middleware(redirect_policy(REDIRECTS_FOLLOWED)).build()
}

/// A middleware that sends none of the agent's requests: each fails at once with `why`.
fn refuse(why: String) -> impl Fn(ureq::Request, ureq::MiddlewareNext) -> Result<ureq::Response, ureq::Error> + Send + Sync + 'static {
    move |_: ureq::Request, _: ureq::MiddlewareNext| Err(std::io::Error::other(why.clone()).into())
}

/// Why MyOrbiter sends nothing except its update check, when a proxy set in the environment
/// can't be used (`presence::route`); none when no proxy is set or it can be used. For the page,
/// which says it where it says a service can't be reached.
#[tauri::command]
fn proxy_problem() -> Option<String> {
    match presence::route() {
        presence::Route::Unusable(why) => Some(why),
        _ => None,
    }
}

/// The redirects MyOrbiter follows, each from one address to one other and nothing wider (https,
/// that host, its default port). cdn.warframestat.us answers a picture with a 301 to WFCD's
/// repository on raw.githubusercontent.com (seen in November 2026), which `images.rs` asks first
/// anyway: refused, a picture neither has would count as a failure rather than as missing, and be
/// asked for again every time it is shown instead of once a day.
const REDIRECTS_FOLLOWED: &[(&str, &str)] = &[("https://cdn.warframestat.us/", "https://raw.githubusercontent.com/")];

/// The time limit of a followed redirect's request. The first request's own limit can't be read
/// back from it; the one caller a followed redirect serves (`images.rs`) allows this.
const REDIRECT_TIMEOUT: Duration = Duration::from_secs(15);

/// Whether a redirect from `url` to `location` is one of `followed`: both addresses start with the
/// pair's (scheme, host and the slash after it, so no other port, user name or longer host name).
fn redirect_listed(followed: &[(&str, &str)], url: &str, location: &str) -> bool {
    let starts = |s: &str, p: &str| s.get(..p.len()).is_some_and(|h| h.eq_ignore_ascii_case(p));
    followed.iter().any(|(from, to)| starts(url, from) && starts(location, to))
}

/// A redirect (3xx) the agent doesn't follow, as an error; one `followed` names, for a GET, asked
/// once more at its new address through `request` (so a second redirect gets the same treatment),
/// with the first request's headers but its Authorization and Cookie. The log names the hosts
/// only: a Discord webhook's address is a secret.
fn redirect_policy(followed: &'static [(&'static str, &'static str)]) -> impl Fn(ureq::Request, ureq::MiddlewareNext) -> Result<ureq::Response, ureq::Error> + Send + Sync + 'static {
    move |req: ureq::Request, next: ureq::MiddlewareNext| {
        let first = req.clone();
        let resp = next.handle(req)?;
        let code = resp.status();
        if !(300..400).contains(&code) {
            return Ok(resp);
        }
        let from = host_of(resp.get_url()).to_string();
        let location = resp.header("location").unwrap_or("").to_string();
        let to = Some(host_of(&location)).filter(|h| !h.is_empty()).unwrap_or(&from).to_string();
        if first.method() == "GET" && redirect_listed(followed, resp.get_url(), &location) {
            log::debug!(target: "myorbiter::http", "{from} answered {code}, a redirect to {to}: followed");
            let mut hop = request("GET", &location).timeout(REDIRECT_TIMEOUT);
            for name in first.header_names() {
                if name.eq_ignore_ascii_case("authorization") || name.eq_ignore_ascii_case("cookie") {
                    continue;
                }
                if let Some(value) = first.header(&name) {
                    hop = hop.set(&header_case(&name), value);
                }
            }
            return hop.call();
        }
        log::warn!(target: "myorbiter::http", "{from} answered {code}, a redirect to {to}: not followed");
        Err(ureq::Error::Status(code, resp))
    }
}

/// A header name as `request` writes it, each word capitalised (User-Agent): ureq gives names back
/// lowercased, and `set` replaces a header only under the same case, so the User-Agent copied
/// onto a followed redirect's request would otherwise go out twice.
fn header_case(name: &str) -> String {
    let word = |w: &str| {
        let mut c = w.chars();
        c.next().map_or(String::new(), |f| f.to_ascii_uppercase().to_string() + &c.as_str().to_ascii_lowercase())
    };
    name.split('-').map(word).collect::<Vec<_>>().join("-")
}

/// The host (and port) of an absolute address; "" for a relative one.
fn host_of(url: &str) -> &str {
    let Some((_, rest)) = url.split_once("://") else { return "" };
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..end];
    // Never the user name or password an address might carry.
    authority.rsplit_once('@').map_or(authority, |(_, h)| h)
}

/// Every HTTP request MyOrbiter makes starts here, already carrying `user_agent()`. One caller
/// sets the updater's in its place: a first read of a channel's file, a new install's or a
/// following install's (updates.rs, `first_read`), so that an update check sends no MyOrbiter
/// version.
pub(crate) fn request(method: &str, url: &str) -> ureq::Request {
    http_agent().request(method, url).set("User-Agent", &user_agent())
}

/// The most of one answer's body MyOrbiter reads as JSON (warframe.market's item and riven lists,
/// the worldstate, the drop tables, WFCD's tables, the recipe export): the largest real one is a
/// few megabytes. More is a service gone wrong, or something answering in its place.
pub(crate) const MAX_BODY: u64 = 64 * 1024 * 1024;

/// An answer's body, read whole up to `MAX_BODY` (ureq's `into_json` reads with no limit). More is
/// an error of kind `FileTooLarge`, never a body cut short and read as if whole; any other error
/// is the connection's.
pub(crate) fn read_body(body: impl std::io::Read) -> std::io::Result<Vec<u8>> {
    use std::io::Read;
    let mut bytes = Vec::new();
    body.take(MAX_BODY + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_BODY {
        return Err(std::io::Error::new(std::io::ErrorKind::FileTooLarge, format!("the answer is larger than {} MiB", MAX_BODY >> 20)));
    }
    Ok(bytes)
}

/// An answer's body as JSON, read up to `MAX_BODY`.
pub(crate) fn json_reply(resp: ureq::Response) -> Result<Value, String> {
    let bytes = read_body(resp.into_reader()).map_err(|e| e.to_string())?;
    serde_json::from_slice(&bytes).map_err(|e| e.to_string())
}

/// Writes `bytes` to a temp file beside `path`, flushes it to disk and renames it into place, so
/// a crash or power cut leaves the old file or the new one, never half of one. `private`: only
/// this user can read it (the temp file is created that way, so it never is readable by others).
pub(crate) fn write_atomic(path: &Path, bytes: &[u8], private: bool) -> std::io::Result<()> {
    use std::io::Write;
    static SEQ: AtomicU64 = AtomicU64::new(0);
    let dir = path.parent().unwrap_or(Path::new("."));
    fs::create_dir_all(dir)?;
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("file");
    let tmp = dir.join(format!(".{name}.{}.{}.tmp", std::process::id(), SEQ.fetch_add(1, Ordering::Relaxed)));
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        if private {
            options.mode(0o600);
        }
    }
    #[cfg(not(unix))]
    let _ = private;
    let result = options.open(&tmp).and_then(|mut f| {
        f.write_all(bytes)?;
        f.sync_all()
    });
    let result = result.and_then(|()| rename_replacing(&tmp, path));
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

/// `fs::rename` over a file that may exist. On Windows a scanner or a backup tool can hold the
/// target open for a moment (access denied, or a sharing violation): tried again a few times over
/// about a second before giving up, rather than losing the save.
pub(crate) fn rename_replacing(from: &Path, to: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        let mut wait = Duration::from_millis(50);
        for _ in 0..5 {
            match fs::rename(from, to) {
                Ok(()) => return Ok(()),
                // 5: access denied; 32: in use by another process; 33: part of it locked.
                Err(e) if matches!(e.raw_os_error(), Some(5 | 32 | 33)) => {
                    std::thread::sleep(wait);
                    wait *= 2;
                }
                Err(e) => return Err(e),
            }
        }
    }
    fs::rename(from, to)
}

enum Unavailable {
    /// The API answered, just not with this part.
    Refused,
    /// The API answered "too many requests" (429).
    Limited,
    /// No answer at all (offline, DNS, timeout).
    Unreachable,
}

/// One part of the worldstate ("fissures"), or all of it (an empty path).
fn get_json(path: &str) -> Result<Value, Unavailable> {
    let url = if path.is_empty() { WORLDSTATE.to_string() } else { format!("{WORLDSTATE}/{path}") };
    get_json_at(&url)
}

fn get_json_at(url: &str) -> Result<Value, Unavailable> {
    match request("GET", url)
        .query("language", "en")
        .timeout(Duration::from_secs(10))
        .call()
    {
        Ok(resp) => json_reply(resp).map_err(|_| Unavailable::Refused),
        Err(ureq::Error::Status(429, _)) => Err(Unavailable::Limited),
        Err(ureq::Error::Status(..)) => Err(Unavailable::Refused),
        Err(ureq::Error::Transport(_)) => Err(Unavailable::Unreachable),
    }
}

const WORLDSTATE_PARTS: &[&str] = &[
    "fissures", "vaultTrader", "voidTrader", "invasions", "nightwave", "sortie", "archonHunt",
    "steelPath", "duviriCycle", "earthCycle", "cetusCycle", "vallisCycle", "cambionCycle",
    "zarimanCycle", "alerts", "dailyDeals", "syndicateMissions", "events", "archimedeas",
    "calendar", "descendia",
];

/// After this many parts refused in a row, the rest of a read's parts aren't asked for: a service
/// answering every address with an error would only be asked 21 times more.
const REFUSED_IN_A_ROW: usize = 3;

/// Each worldstate part asked for on its own, `null` where it isn't given. Once the API can't be
/// reached at all (or `reachable` is false: the whole worldstate couldn't be), the other parts
/// won't fare better: they aren't asked, rather than waiting out a timeout for each of them. The
/// same once it answers "too many requests" (429), and once `REFUSED_IN_A_ROW` parts in a row are
/// refused; one refused part (a 404) says nothing about the others.
fn each_part(mut get: impl FnMut(&str) -> Result<Value, Unavailable>, mut reachable: bool) -> serde_json::Map<String, Value> {
    let mut out = serde_json::Map::new();
    let mut refused = 0;
    for part in WORLDSTATE_PARTS {
        let value = if reachable {
            match get(part) {
                Ok(v) => {
                    refused = 0;
                    Some(v)
                }
                Err(Unavailable::Refused) => {
                    refused += 1;
                    reachable = refused < REFUSED_IN_A_ROW;
                    None
                }
                Err(Unavailable::Limited | Unavailable::Unreachable) => {
                    reachable = false;
                    None
                }
            }
        } else {
            None
        };
        out.insert((*part).to_string(), value.unwrap_or(Value::Null));
    }
    out
}

/// The worldstate's parts as `get` gives them: the whole worldstate in one request (the same parts
/// as asking for each), one part at a time only if that answer can't be used (`each_part`), and
/// not at all after "too many requests" or no answer.
fn read_world(mut get: impl FnMut(&str) -> Result<Value, Unavailable>) -> serde_json::Map<String, Value> {
    let mut out = serde_json::Map::new();
    let whole = get("");
    if let Ok(Value::Object(all)) = &whole {
        for part in WORLDSTATE_PARTS {
            out.insert((*part).to_string(), all.get(*part).cloned().unwrap_or(Value::Null));
        }
    }
    if out.is_empty() {
        out = each_part(get, !matches!(whole, Err(Unavailable::Unreachable | Unavailable::Limited)));
    }
    out
}

/// Active void fissures and Varzia's Prime Resurgence stock. Failures come back as `null` per
/// field so the rest of the app keeps working offline.
#[tauri::command]
async fn worldstate(app: tauri::AppHandle) -> Value {
    let dir = app.path().app_config_dir().ok();
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = read_world(get_json);
        // api.warframestat.us down or behind the game: what it couldn't give, from the game's own file.
        const FROM_GAME: [&str; 10] = ["fissures", "voidTrader", "vaultTrader", "earthCycle", "cetusCycle", "vallisCycle", "cambionCycle", "sortie", "archonHunt", "syndicateMissions"];
        let missing = |out: &serde_json::Map<String, Value>, k: &str| match out.get(k) {
            None | Some(Value::Null) => true,
            Some(Value::Array(a)) => a.is_empty(),
            _ => false,
        };
        if FROM_GAME.iter().any(|k| missing(&out, k)) {
            let no_fissures = missing(&out, "fissures");
            if let Some(game) = dir.as_deref().and_then(|d| fissures::from_game(d).ok()) {
                for k in FROM_GAME {
                    if missing(&out, k) {
                        if let Some(v) = game.get(k) {
                            out.insert(k.into(), v.clone());
                        }
                    }
                }
                // Said on Home only when the API gave no fissures at all, not for one part it refused.
                out.insert("fromGame".into(), Value::Bool(no_fissures));
            }
        }
        Value::Object(out)
    })
    .await
    .unwrap_or(Value::Null)
}

/// The relic data from the official drop tables (see relicdata.rs): cached for half a day, or
/// checked now with `force`.
#[tauri::command]
async fn relic_data(app: tauri::AppHandle, force: Option<bool>) -> Result<Value, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let data = relicdata::relic_data(&dir, force.unwrap_or(false)).map_err(|e| {
            log::warn!(target: "myorbiter::relics", "drop tables couldn't be read: {e}");
            e
        })?;
        // TennoScope's reward reader goes by these too (see bridge.rs, RELICS_FILE): written when
        // they changed, since its time makes the page read the collection again.
        if let Some(rt) = bridge::runtime_dir() {
            match bridge::write_relics_changed(&rt, &data) {
                Ok(true) => log::info!(target: "myorbiter::relics", "drop tables {} ({} relics) written for TennoScope", data["hash"].as_str().unwrap_or("?"), data["relics"].as_array().map_or(0, Vec::len)),
                Ok(false) => {}
                Err(e) => log::warn!(target: "myorbiter::relics", "writing the drop tables for TennoScope failed: {e}"),
            }
        }
        Ok(data)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Saves an export (CSV) in your Downloads folder as `myorbiter-<what>-<date>.csv`, never over an
/// existing file. Returns where it went. Off the main thread, as file writes here all are: the
/// window's event loop runs there, and a slow disk would hold up its painting.
#[tauri::command(async)]
fn export_file(app: tauri::AppHandle, what: String, text: String, day: Option<String>) -> Result<String, String> {
    if what.is_empty() || !what.bytes().all(|b| b.is_ascii_lowercase() || b == b'-') {
        return Err("bad export name".into());
    }
    let dir = app.path().download_dir().or_else(|_| app.path().home_dir()).map_err(|e| e.to_string())?;
    // The page's own date (local time, so a file saved after midnight isn't named for yesterday);
    // today in UTC if it sent none or something that isn't a date.
    let day = day.filter(|d| is_day(d)).unwrap_or_else(chrono_day);
    if text.len() > MAX_EXPORT_BYTES {
        return Err("that export is too large".into());
    }
    // Always a new file: `create_new` never writes through a link already lying there under the
    // name, or over a file, and a name taken means the next number.
    for n in 1..1000 {
        let path = if n == 1 { dir.join(format!("myorbiter-{what}-{day}.csv")) } else { dir.join(format!("myorbiter-{what}-{day}-{n}.csv")) };
        match create_export(&path) {
            Ok(f) => {
                write_whole(&path, f, text.as_bytes()).map_err(|e| e.to_string())?;
                return Ok(path.display().to_string());
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("too many exports of that name today".into())
}

/// A new export file at `path`, never one already there. Only the player can read it (0600 on
/// Unix), as the log: it names the same trade partners.
fn create_export(path: &Path) -> std::io::Result<fs::File> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}

/// Writes all of `bytes` to `out`, the file just made at `path`, or removes the file: a disk that
/// fills up partway leaves no half a CSV behind.
fn write_whole(path: &Path, mut out: impl std::io::Write, bytes: &[u8]) -> std::io::Result<()> {
    let result = out.write_all(bytes).and_then(|()| out.flush());
    // Closed before it's removed (Windows deletes an open file only once it's closed).
    drop(out);
    if result.is_err() {
        let _ = fs::remove_file(path);
    }
    result
}

/// The largest CSV export: a year of sales or trades is well under a megabyte.
const MAX_EXPORT_BYTES: usize = 16 << 20;

/// "2026-11-02": four digits, two, two.
fn is_day(d: &str) -> bool {
    let b = d.as_bytes();
    b.len() == 10 && b[4] == b'-' && b[7] == b'-' && b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

/// Today's date (UTC) as YYYY-MM-DD, without a date library.
fn chrono_day() -> String {
    civil_day(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs() / 86_400) as i64)
}

/// Days since 1970-01-01 as YYYY-MM-DD (Howard Hinnant's civil-from-days).
fn civil_day(days: i64) -> String {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}")
}

/// A Discord webhook address, nothing else (the page checks too): MyOrbiter posts only to these.
fn discord_webhook(url: &str) -> bool {
    let rest = ["https://discord.com/api/webhooks/", "https://discordapp.com/api/webhooks/", "https://ptb.discord.com/api/webhooks/", "https://canary.discord.com/api/webhooks/"]
        .iter()
        .find_map(|p| url.strip_prefix(p));
    let Some((id, token)) = rest.and_then(|r| r.split_once('/')) else { return false };
    !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()) && !token.is_empty() && token.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// Posts a notification to your Discord webhook (Settings → notifications), for when you're away.
/// Only to the address confirmed outside the page (`discord_confirm`): the page names the address
/// it posts to, so a page gone wrong could otherwise send anything anywhere on Discord. Never asks
/// itself: a notification may go out while the player is away, and nothing should wait on a
/// dialog then.
#[tauri::command]
async fn discord_post(app: tauri::AppHandle, url: String, content: String) -> Result<(), String> {
    if !discord_webhook(&url) {
        return Err("not a Discord webhook address".into());
    }
    if discord_kept(&app)?.1.as_deref() != Some(url.as_str()) {
        return Err("not sent: that Discord address isn't confirmed (Notifications, Choose, Discord)".into());
    }
    // Notifications come a few at a time: more than this in a minute isn't MyOrbiter's own use, and
    // a page gone wrong mustn't post the log or chats out by the hundred.
    {
        let mut sent = DISCORD_SENT.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        sent.retain(|t| now.duration_since(*t) < Duration::from_secs(60));
        if sent.len() >= DISCORD_PER_MINUTE {
            return Err("too many Discord posts this minute".into());
        }
        sent.push(now);
    }
    let content: String = content.chars().take(1900).collect();
    tauri::async_runtime::spawn_blocking(move || {
        request("POST", &url)
            .timeout(Duration::from_secs(10))
            .send_json(serde_json::json!({ "username": "MyOrbiter", "content": content, "allowed_mentions": { "parse": [] } }))
            .map(|_| ())
            // Never the error's own text: it carries the webhook address, token and all.
            .map_err(|e| match e {
                ureq::Error::Status(code, _) => format!("Discord answered {code}"),
                ureq::Error::Transport(_) => "couldn't reach Discord".to_string(),
            })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Discord posts in the last minute, and the most there may be (see discord_post).
static DISCORD_SENT: Mutex<Vec<Instant>> = Mutex::new(Vec::new());
const DISCORD_PER_MINUTE: usize = 20;

/// Whether the player said no to a new address since MyOrbiter started: then no new address is
/// asked about again until a restart, so a page gone wrong can't wear the player down with one
/// confirmation after another.
static DISCORD_DECLINED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// One confirmation at a time.
static DISCORD_ASKING: tauri::async_runtime::Mutex<()> = tauri::async_runtime::Mutex::const_new(());

#[derive(Debug, PartialEq)]
enum DiscordAddress {
    /// The one confirmed before.
    Kept,
    /// New, but the player turned one down since MyOrbiter started: not asked.
    Declined,
    /// New: ask.
    Ask,
}

fn discord_address(kept: Option<&str>, declined_one: bool, url: &str) -> DiscordAddress {
    if kept == Some(url) {
        DiscordAddress::Kept
    } else if declined_one {
        DiscordAddress::Declined
    } else {
        DiscordAddress::Ask
    }
}

/// The confirmed Discord address's file in the config folder (written by `write_atomic`, removed
/// by `discord_forget` when the address field is emptied).
pub(crate) const DISCORD_FILE: &str = "discord-webhook";

/// The address confirmed before, from MyOrbiter's config folder (`discord-webhook`).
fn discord_kept(app: &tauri::AppHandle) -> Result<(PathBuf, Option<String>), String> {
    let file = app.path().app_config_dir().map_err(|e| e.to_string())?.join(DISCORD_FILE);
    let kept = fs::read_to_string(&file).ok().map(|k| k.trim().to_owned());
    Ok((file, kept))
}

/// Notifications → Choose → Discord: whether `url` is the address the player confirmed, asking
/// when it's new. The page calls this while the player is there (`discordAsk`): when the address
/// field is left, by Send a test to Discord, and once as MyOrbiter starts for one saved before
/// (`discord_post` never asks). A new address is
/// confirmed in a native dialog over MyOrbiter's window (not in the page), which names the webhook
/// (never its token); a yes keeps it in MyOrbiter's config folder (`discord-webhook`), which the
/// page can't write, in place of the one before. While a dialog is open, another new address is
/// refused rather than queued.
#[tauri::command]
async fn discord_confirm(app: tauri::AppHandle, url: String) -> Result<bool, String> {
    if !discord_webhook(&url) {
        return Err("not a Discord webhook address".into());
    }
    if discord_kept(&app)?.1.as_deref() == Some(url.as_str()) {
        return Ok(true);
    }
    let Ok(_one) = DISCORD_ASKING.try_lock() else { return Ok(false) };
    let url = url.as_str();
    let app = &app;
    // Read again under the lock: a dialog may have confirmed this address since the first read.
    let (file, kept) = discord_kept(app)?;
    match discord_address(kept.as_deref(), DISCORD_DECLINED.load(Ordering::SeqCst), url) {
        DiscordAddress::Kept => return Ok(true),
        DiscordAddress::Declined => return Err("MyOrbiter asks about one new Discord address at a time and stops after a no: restart MyOrbiter to be asked again".into()),
        DiscordAddress::Ask => {}
    }
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
    let id = url.trim_end_matches('/').rsplit('/').nth(1).unwrap_or("").to_owned();
    let host = url.split('/').nth(2).unwrap_or("discord.com").to_owned();
    let text = format!(
        "Send MyOrbiter's notifications to Discord webhook {id} on {host}?\n\nMyOrbiter posts there the kinds of notification ticked under Send these to Discord. Five are ticked to begin with (rivens you watch for, cheap parts and arcanes, fissures you watch for, someone whispers you, something sold), and all of them but the fissures carry other players' names.{} Say yes only if you pasted this address yourself.",
        if kept.as_deref().is_some_and(|k| !k.is_empty()) { " It replaces the webhook MyOrbiter posted to before." } else { "" }
    );
    let ask = app.clone();
    let yes = tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = ask.dialog().message(text).title("A new Discord webhook").kind(MessageDialogKind::Info).buttons(MessageDialogButtons::OkCancelCustom("Send to this webhook".into(), "Don't send".into()));
        if let Some(window) = ask.get_webview_window("main") {
            dialog = dialog.parent(&window);
        }
        dialog.blocking_show()
    })
    .await
    // A dialog that couldn't be shown isn't a no: asked again next time.
    .map_err(|e| format!("couldn't ask about the Discord address: {e}"))?;
    if yes {
        write_atomic(&file, url.as_bytes(), true).map_err(|e| format!("couldn't keep the Discord address: {e}"))?;
        log::info!(target: "myorbiter::notify", "Discord webhook {id} confirmed");
    } else {
        DISCORD_DECLINED.store(true, Ordering::SeqCst);
        log::info!(target: "myorbiter::notify", "Discord webhook {id} turned down; no other new one is asked about until MyOrbiter restarts");
    }
    Ok(yes)
}

/// Removes the confirmed address's file from `dir` when `field` (the address field's value) is
/// empty; an address still in the field, even one that isn't a webhook, keeps it. A file already
/// gone counts as removed. Whether a file was removed.
fn forget_discord_address(dir: &Path, field: &str) -> std::io::Result<bool> {
    if !field.trim().is_empty() {
        return Ok(false);
    }
    match fs::remove_file(dir.join(DISCORD_FILE)) {
        Ok(()) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

/// Notifications → Choose → Discord, the address field emptied: the confirmed address
/// (`discord-webhook`, with its token) leaves the config folder. The page passes the field's value
/// and nothing is removed unless it is empty. Pausing notifications or unticking kinds never calls
/// this. A turned-down address stays turned down until a restart, as in `discord_confirm`. Off the
/// main thread, like every command that touches the disk.
#[tauri::command(async)]
fn discord_forget(app: tauri::AppHandle, field: String) -> Result<(), String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    match forget_discord_address(&dir, &field) {
        Ok(true) => log::info!(target: "myorbiter::notify", "Discord address cleared; its file removed"),
        Ok(false) => {}
        Err(e) => {
            log::warn!(target: "myorbiter::notify", "Discord address cleared, but its file couldn't be removed: {e}");
            return Err(format!("couldn't remove the Discord address: {e}"));
        }
    }
    Ok(())
}

/// Every Foundry recipe, parts' own blueprints included (see recipes.rs): cached for a week.
#[tauri::command]
async fn recipe_data(app: tauri::AppHandle) -> Result<Value, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || recipes::recipe_data(&dir))
        .await
        .map_err(|e| e.to_string())?
}

/// Where `find_ee_log` last found the log, and when: it reads Steam's library list and checks
/// every library, which needn't happen on every 2-second poll.
static FOUND_LOG: Mutex<Option<(Option<PathBuf>, Instant)>> = Mutex::new(None);
const FIND_AGAIN: Duration = Duration::from_secs(60);

/// The log found by the last look while it is under `FIND_AGAIN` old and still there, and no log
/// while a look that found none is under `FIND_AGAIN` old; else what `find` finds now (remembered
/// from `now`, a miss too).
fn kept_or_found(found: &mut Option<(Option<PathBuf>, Instant)>, now: Instant, find: impl FnOnce() -> Option<PathBuf>) -> Option<PathBuf> {
    if let Some((Some(path), at)) = found.as_ref() {
        if now.saturating_duration_since(*at) < FIND_AGAIN && path.is_file() {
            return Some(path.clone());
        }
    }
    if let Some((None, at)) = found.as_ref() {
        if now.saturating_duration_since(*at) < FIND_AGAIN {
            return None;
        }
    }
    let path = find();
    *found = Some((path.clone(), now));
    path
}

/// The log to follow: the one set in Settings, else the one found (`search`).
fn log_to_follow(set: Option<String>, search: impl FnOnce() -> Option<PathBuf>) -> Result<Option<PathBuf>, String> {
    Ok(ee_log_from(set)?.or_else(search))
}

fn ee_log_path() -> Option<PathBuf> {
    let mut found = FOUND_LOG.lock().unwrap_or_else(|e| e.into_inner());
    let before = found.as_ref().and_then(|(p, _)| p.clone());
    kept_or_found(&mut found, Instant::now(), || {
        let (path, passed) = find_ee_log_passing_over();
        static PASSED: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        if let Some(line) = passed_over_line(PASSED.swap(passed, std::sync::atomic::Ordering::Relaxed), passed) {
            log::warn!(target: "myorbiter::ee_log", "{line}");
        }
        // Said once when MyOrbiter starts looking, then whenever it changes.
        static SAID: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
        if path != before || !SAID.swap(true, std::sync::atomic::Ordering::Relaxed) {
            match &path {
                Some(p) => log::info!(target: "myorbiter::ee_log", "found at {}", p.display()),
                None => log::warn!(target: "myorbiter::ee_log", "not found in any Steam library (set its path in Settings)"),
            }
        }
        path
    })
}

/// The line for MyOrbiter's log when a look for the game's log passed over `now` logs another user
/// on the computer owns (Linux), `before` on the look before: said when it happens, and again only
/// when the number changes. No path: the found log's is written already.
fn passed_over_line(before: usize, now: usize) -> Option<String> {
    (now > 0 && now != before).then(|| format!("passed over {now} EE.log{} in a Steam library: the log file{} to another user than the one MyOrbiter runs as", if now == 1 { "" } else { "s" }, if now == 1 { " belongs" } else { "s belong" }))
}

/// Warframe's display mode from its EE.cfg, beside the log ("MODE_BORDERLESS", "MODE_FULLSCREEN",
/// "MODE_WINDOWED"). On Windows an overlay can't draw over exclusive fullscreen, so MyOrbiter says so.
#[tauri::command(async)]
fn warframe_window_mode(path: Option<String>) -> Option<String> {
    window_mode_beside(&log_to_follow(path, ee_log_path).ok()??)
}

/// The most of an EE.cfg read: the game's settings, a few KB.
const EE_CFG_MAX: u64 = 1 << 20;

/// The display mode from the EE.cfg beside the log at `log`.
fn window_mode_beside(log: &Path) -> Option<String> {
    let bytes = myorbiter_data::read_capped(&log.parent()?.join("EE.cfg"), EE_CFG_MAX).ok()?;
    window_mode(&String::from_utf8(bytes).ok()?)
}

fn window_mode(cfg: &str) -> Option<String> {
    cfg.lines()
        .find_map(|l| l.trim().strip_prefix("Graphics.WindowMode="))
        .map(|v| v.trim().to_string())
        .filter(|v| v.starts_with("MODE_") && v.len() < 40 && v.bytes().all(|b| b.is_ascii_uppercase() || b == b'_'))
}

/// What Warframe's EE.log says about the current fissure: the squad's relics, the reward screen.
/// `None` when the log can't be found (game never run under this Steam, or a custom path is wrong).
#[tauri::command]
async fn mission_state(app: tauri::AppHandle, path: Option<String>) -> Result<Option<MissionState>, String> {
    // The first read of a long session's log can be large; keep it off the async workers.
    tauri::async_runtime::spawn_blocking(move || {
        let Some(path) = log_to_follow(path, ee_log_path)? else { return Ok(None) };
        let follower = app.state::<Mutex<LogFollower>>();
        // A panic mid-read leaves the follower at a line boundary at worst; keep going.
        let mut follower = follower.lock().unwrap_or_else(|e| e.into_inner());
        match follower.poll(&path) {
            Ok(state) => Ok(Some(state.clone())),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(format!("{}: {e}", path.display())),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Every relic reward screen TennoScope has read, from its own log files (the current one and
/// the ones it rotated out), oldest first: the history behind Stats' relic runs. With `since`, the
/// key of the page's last pass: nothing is read, and no screens come back, when no log file's
/// size or time changed since.
#[tauri::command]
async fn reward_screens(dir: Option<String>, since: Option<String>) -> Result<myorbiter_data::reward_log::LoggedScreens, String> {
    let dir = data_dir(dir)?;
    tauri::async_runtime::spawn_blocking(move || {
        myorbiter_data::reward_log::reward_logs_since(&myorbiter_data::reward_log::reward_log_dirs(&dir), since.as_deref())
    })
    .await
    .map_err(|e| e.to_string())
}

/// The last time TennoScope's log says it failed to start, and why: MyOrbiter says so when the
/// TennoScope it starts keeps stopping.
#[tauri::command]
async fn tennoscope_failure(dir: Option<String>) -> Result<Option<myorbiter_data::reward_log::StartFailure>, String> {
    let dir = data_dir(dir)?;
    tauri::async_runtime::spawn_blocking(move || myorbiter_data::reward_log::last_start_failure(&myorbiter_data::reward_log::reward_log_dirs(&dir)))
        .await
        .map_err(|e| e.to_string())
}

// ------------------------------------------------------------------ warframe.market

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, market::MarketError> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
struct MarketAccount {
    linked: bool,
    backing: &'static str,
    profile: Option<market::Profile>,
    error: Option<String>,
}

/// The keyring is asked over D-Bus (and may wait for you to unlock it), so all of this runs on a
/// blocking thread.
#[tauri::command]
async fn market_account(app: tauri::AppHandle) -> Result<MarketAccount, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let client = app.state::<market::Client>();
        if !client.linked() {
            return MarketAccount { linked: false, backing: client.store.backing(), profile: None, error: None };
        }
        let me = client.me().map_err(|e| e.to_string());
        let backing = client.store.backing();
        match me {
            Ok(p) => MarketAccount { linked: true, backing, profile: Some(p), error: None },
            Err(e) => MarketAccount { linked: true, backing, profile: None, error: Some(e) },
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn market_sign_in(app: tauri::AppHandle, email: String, password: String) -> Result<market::Profile, String> {
    blocking(move || app.state::<market::Client>().sign_in(&email, &password)).await
}

#[tauri::command]
async fn market_use_token(app: tauri::AppHandle, token: String) -> Result<market::Profile, String> {
    blocking(move || app.state::<market::Client>().use_token(&token)).await
}

#[tauri::command]
async fn market_sign_out(app: tauri::AppHandle) -> Result<(), String> {
    // Clearing the keyring entry waits on D-Bus. An error is the words the page shows: the sign-in
    // is still where the next start finds it, so the app stays signed in (`TokenStore::clear`).
    let client = app.clone();
    let (out, linked) = tauri::async_runtime::spawn_blocking(move || {
        let client = client.state::<market::Client>();
        let out = client.sign_out();
        (out, client.linked())
    })
    .await
    .map_err(|e| e.to_string())?;
    // Signed out: the status connection signed in with that account goes too.
    if !linked {
        app.state::<presence::Presence>().close();
    }
    out
}

#[tauri::command]
async fn market_items(app: tauri::AppHandle) -> Result<Value, String> {
    let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    blocking(move || market::items(&cache)).await
}

/// An item's top builds on Nox's Frame (noxsframe.rs): read when its builds are opened, kept a week.
#[tauri::command]
async fn nox_item_builds(app: tauri::AppHandle, item: String, refresh: Option<bool>) -> Result<Value, String> {
    let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || noxsframe::item_builds(&cache, &item, refresh == Some(true))).await.map_err(|e| e.to_string())?
}

/// One Nox's Frame build, read when it's opened and kept a week. `cachedOnly`: null when not kept.
#[tauri::command]
async fn nox_build(app: tauri::AppHandle, path: String, refresh: Option<bool>, cached_only: Option<bool>) -> Result<Value, String> {
    let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || noxsframe::build(&cache, &path, refresh == Some(true), cached_only == Some(true))).await.map_err(|e| e.to_string())?
}

/// A pasted Nox's Frame build code, unpacked (no network).
#[tauri::command]
fn nox_decode_code(code: String) -> Result<Value, String> {
    if code.len() > 64 * 1024 {
        return Err("that's too long for a build code".into());
    }
    noxsframe::decode_code(&code)
}

#[tauri::command]
async fn market_riven_meta(app: tauri::AppHandle) -> Result<Value, String> {
    let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    blocking(move || market::riven_meta(&cache)).await
}

/// What MyOrbiter last read from the network and keeps for its next start, so pages show it at once
/// and update as new reads come in. Each is one JSON file in the cache folder; what's in it, and
/// when it stops counting, is the page's business (see src/lib/saved.ts).
const SAVED: [&str; 3] = ["riven-prices", "worldstate", "riven-trades"];

fn saved_path(app: &tauri::AppHandle, name: &str) -> Result<std::path::PathBuf, String> {
    if !SAVED.contains(&name) {
        return Err(format!("nothing is saved as {name}"));
    }
    Ok(app.path().app_cache_dir().map_err(|e| e.to_string())?.join(format!("{name}.json")))
}

/// What was saved as `name`; null when there's nothing (yet), or it can't be read.
#[tauri::command(async)]
fn saved_read(app: tauri::AppHandle, name: String) -> Value {
    saved_path(&app, &name)
        .ok()
        .and_then(|path| fs::read(path).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or(Value::Null)
}

#[tauri::command(async)]
fn saved_write(app: tauri::AppHandle, name: String, value: Value) -> Result<(), String> {
    let path = saved_path(&app, &name)?;
    let bytes = serde_json::to_vec(&value).map_err(|e| e.to_string())?;
    write_atomic(&path, &bytes, false).map_err(|e| e.to_string())
}

#[tauri::command]
async fn market_riven_auctions(app: tauri::AppHandle, weapon: String, positive: Vec<String>, negative: Option<String>) -> Result<Value, String> {
    blocking(move || app.state::<market::Client>().riven_auctions(&weapon, &positive, negative.as_deref())).await
}

#[tauri::command]
async fn market_my_orders(app: tauri::AppHandle) -> Result<Vec<market::Order>, String> {
    blocking(move || app.state::<market::Client>().my_orders()).await
}

#[tauri::command]
async fn market_order_book(app: tauri::AppHandle, slug: String) -> Result<Vec<market::BookOrder>, String> {
    blocking(move || app.state::<market::Client>().order_book(&slug)).await
}

/// warframe.market's live feed of new orders (cheap-buy alerts): on or off, and how it's doing.
#[tauri::command]
fn market_feed(app: tauri::AppHandle, on: bool) -> feed::FeedState {
    let f = app.state::<feed::Feed>();
    f.set(app.clone(), on);
    f.state()
}

/// How the live feed is doing. Async, on a blocking thread: the page asks every 30 s, and a
/// synchronous command runs on the main thread, where a wait for the feed's lock would hold up
/// the window.
#[tauri::command]
async fn market_feed_state(app: tauri::AppHandle) -> Result<feed::FeedState, String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<feed::Feed>().state()).await.map_err(|e| e.to_string())
}

/// A player's closed orders on warframe.market (yours, for importing sales).
#[tauri::command]
async fn market_closed_orders(app: tauri::AppHandle, name: String) -> Result<Vec<market::ClosedOrder>, String> {
    blocking(move || app.state::<market::Client>().closed_orders(&name)).await
}

/// Your riven auctions on warframe.market.
#[tauri::command]
async fn market_my_auctions(app: tauri::AppHandle) -> Result<Value, String> {
    blocking(move || app.state::<market::Client>().my_auctions()).await
}

/// Puts a riven up for auction.
#[tauri::command]
async fn market_create_auction(app: tauri::AppHandle, auction: Value) -> Result<Value, String> {
    blocking(move || app.state::<market::Client>().create_auction(&auction)).await
}

/// Changes an auction's prices or note.
#[tauri::command]
async fn market_update_auction(app: tauri::AppHandle, id: String, change: Value) -> Result<Value, String> {
    blocking(move || app.state::<market::Client>().update_auction(&id, &change)).await
}

/// Takes an auction down.
#[tauri::command]
async fn market_close_auction(app: tauri::AppHandle, id: String) -> Result<(), String> {
    blocking(move || app.state::<market::Client>().close_auction(&id)).await
}

/// An item's daily closed trades on warframe.market, last 90 days.
#[tauri::command]
async fn market_item_history(app: tauri::AppHandle, slug: String) -> Result<Vec<market::PricePoint>, String> {
    blocking(move || app.state::<market::Client>().item_history(&slug)).await
}

/// Your chats on warframe.market's messenger.
#[tauri::command]
async fn market_chats(app: tauri::AppHandle) -> Result<Vec<market::ChatSummary>, String> {
    blocking(move || app.state::<market::Client>().chats()).await
}

/// A trade partner's warframe.market profile (None: no account under that name).
#[tauri::command]
async fn market_user(app: tauri::AppHandle, name: String) -> Result<Option<market::MarketUser>, String> {
    blocking(move || app.state::<market::Client>().user(&name)).await
}

/// The review you've left a player on warframe.market: 1 for +rep, -1 for a report, None for none.
#[tauri::command]
async fn market_my_review(app: tauri::AppHandle, name: String) -> Result<Option<i64>, String> {
    blocking(move || app.state::<market::Client>().my_review_of(&name)).await
}

/// +rep for a trade partner: a positive review with your message, from your account.
#[tauri::command]
async fn market_give_rep(app: tauri::AppHandle, name: String, text: String) -> Result<(), String> {
    blocking(move || app.state::<market::Client>().give_rep(&name, &text)).await
}

#[tauri::command]
async fn market_create(app: tauri::AppHandle, order: market::NewOrder) -> Result<market::Order, String> {
    blocking(move || app.state::<market::Client>().create(&order)).await
}

#[tauri::command]
async fn market_update(app: tauri::AppHandle, id: String, change: market::OrderChange) -> Result<(), String> {
    blocking(move || app.state::<market::Client>().update(&id, &change)).await
}

#[tauri::command]
async fn market_close(app: tauri::AppHandle, id: String, quantity: u32) -> Result<(), String> {
    blocking(move || app.state::<market::Client>().close(&id, quantity)).await
}

#[tauri::command]
async fn market_delete(app: tauri::AppHandle, id: String) -> Result<(), String> {
    blocking(move || app.state::<market::Client>().delete(&id)).await
}

fn settings_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("settings.json"))
}

/// The settings as saved, and the page token the page sends back with each save (see `SaveGate`).
#[derive(serde::Serialize)]
struct LoadedSettings {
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
fn load_settings(app: tauri::AppHandle) -> Result<LoadedSettings, String> {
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

#[tauri::command(async)]
fn tennoscope_status(companion: tauri::State<'_, companion::Companion>) -> companion::Status {
    companion.status()
}

/// Settings → TennoScope → Program → Choose: the program MyOrbiter starts as TennoScope, picked in
/// a native file dialog opened here. The page can't name a program: it can only open the dialog,
/// or have MyOrbiter find TennoScope again (`tennoscope_forget_program`). Only an existing file
/// named like TennoScope is kept (`companion::check_custom`), in MyOrbiter's config folder. None:
/// the dialog was closed without a choice.
#[tauri::command]
async fn tennoscope_choose_program(app: tauri::AppHandle) -> Result<Option<companion::Status>, String> {
    use tauri_plugin_dialog::DialogExt;
    // One dialog at a time, however often the page asks.
    static OPEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if OPEN.swap(true, Ordering::SeqCst) {
        return Ok(None);
    }
    struct Shut;
    impl Drop for Shut {
        fn drop(&mut self) {
            OPEN.store(false, Ordering::SeqCst);
        }
    }
    let _shut = Shut;
    let picked = tauri::async_runtime::spawn_blocking({
        let app = app.clone();
        move || {
            let mut dialog = app.dialog().file().set_title("The TennoScope program MyOrbiter starts");
            if let Some(window) = app.get_webview_window("main") {
                dialog = dialog.set_parent(&window);
            }
            #[cfg(windows)]
            let dialog = dialog.add_filter("TennoScope", &["exe"]);
            // Blocks this thread, not the main one, until the dialog closes.
            dialog.blocking_pick_file()
        }
    })
    .await
    .map_err(|e| e.to_string())?;
    let Some(picked) = picked else { return Ok(None) };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    let companion = app.state::<companion::Companion>();
    companion.set_custom(Some(&path.display().to_string()))?;
    Ok(Some(companion.status()))
}

/// Settings → TennoScope → Program → Find it: MyOrbiter finds TennoScope again (the copy inside
/// MyOrbiter, then an installed one), forgetting the program chosen in the dialog.
#[tauri::command(async)]
fn tennoscope_forget_program(companion: tauri::State<'_, companion::Companion>) -> Result<companion::Status, String> {
    companion.set_custom(None)?;
    Ok(companion.status())
}

/// Starts TennoScope in the background, unless one is running already. `force`: the player pressed
/// Start, so it starts even while MyOrbiter waits out a restart or has stopped trying (the page's
/// routine check, without it, is held back; see `companion::Relaunch`).
#[tauri::command(async)]
fn tennoscope_start(companion: tauri::State<'_, companion::Companion>, force: Option<bool>) -> Result<companion::Status, String> {
    companion.start(force.unwrap_or(false))
}

/// Passes a request (sync, screen-capture permission) to the running TennoScope.
#[tauri::command(async)]
fn tennoscope_ask(companion: tauri::State<'_, companion::Companion>, ask: String) -> Result<(), String> {
    companion.ask(&ask)
}

/// Whether the TennoScope MyOrbiter starts draws its overlay on a solid background (Windows: a
/// transparent one can come out invisible with some drivers). From its next start.
#[tauri::command]
fn tennoscope_opaque_overlay(on: bool) {
    companion::set_opaque_overlay(on);
}

/// Brings up TennoScope's own window.
#[tauri::command(async)]
fn tennoscope_show(companion: tauri::State<'_, companion::Companion>) -> Result<(), String> {
    companion.show()
}

/// Your warframe.market status as MyOrbiter holds it. Async, on a blocking thread, as
/// `market_feed_state`: the page asks every 3 s.
#[tauri::command]
async fn presence_state(app: tauri::AppHandle) -> Result<presence::State, String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<presence::Presence>().state()).await.map_err(|e| e.to_string())
}

/// Hold a status (online, ingame, invisible), or "offline" to close the connection. The token
/// may have to come from the keyring, so this runs on a blocking thread.
#[tauri::command]
async fn presence_set(app: tauri::AppHandle, status: String) -> Result<presence::State, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let held = app.state::<presence::Presence>();
        match presence::Status::parse(&status) {
            Some(s) => {
                // Read again on every reconnect: warframe.market renews the token as it's used.
                let handle = app.clone();
                held.set(s, move || handle.state::<market::Client>().token())?
            }
            None if status == "offline" => held.close(),
            None => return Err(format!("Unknown status {status}")),
        }
        Ok(held.state())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A desktop notification (the page only sends one while MyOrbiter's window isn't focused). `id`:
/// its entry in the page's history, so a click on it opens what it's about. `actions`: buttons of
/// its own, as [action, label] (a sale's "Give +rep"), told to the page as `notice-action`.
/// Answers once the desktop's notification service took it, or with why it didn't (the page notes
/// that with the notification); the notification itself outlives the answer.
#[tauri::command]
async fn notify(app: tauri::AppHandle, summary: String, body: String, id: Option<String>, actions: Option<Vec<(String, String)>>) -> Result<(), String> {
    let answer = desktop::notify(app, summary, body, id, actions.unwrap_or_default());
    tauri::async_runtime::spawn_blocking(move || desktop::sent(&answer, desktop::SEND_WAIT)).await.map_err(|e| e.to_string())?
}

/// Ctrl+Q, and the window's X once the page has saved: quit, stopping the TennoScope MyOrbiter
/// started (see `RunEvent::Exit` in `run`).
#[tauri::command]
fn quit(app: tauri::AppHandle) {
    log::info!(target: "myorbiter::app", "quitting");
    app.exit(0);
}

/// A line for MyOrbiter's log from the window: its errors, and what it tells you (see applog.rs).
/// Off the main thread: it writes to the file (and may move it aside).
#[tauri::command(async)]
fn log_line(level: String, area: String, message: String) {
    applog::from_ui(&level, &area, &message);
}

/// Where the logs are: MyOrbiter's, and TennoScope's (the first of its log folders that exists).
#[derive(serde::Serialize)]
struct LogFolders {
    myorbiter: Option<String>,
    tennoscope: Option<String>,
}

#[tauri::command(async)]
fn log_folders(dir: Option<String>) -> LogFolders {
    let tennoscope = data_dir(dir).ok().and_then(|d| tennoscope_log_dir(&d));
    LogFolders { myorbiter: applog::dir().map(|p| p.display().to_string()), tennoscope: tennoscope.map(|p| p.display().to_string()) }
}

/// The first of TennoScope's log folders under its data folder `data` that exists.
fn tennoscope_log_dir(data: &Path) -> Option<PathBuf> {
    myorbiter_data::reward_log::reward_log_dirs(data).into_iter().find(|p| p.is_dir())
}

/// A log folder the page may ask to open: these two names and nothing else. Anything else the page
/// sends (a path among them) fails as the command's arguments are read, before anything runs.
#[derive(serde::Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum LogFolder {
    Myorbiter,
    Tennoscope,
}

/// Opens a log folder in the file manager (`folder::open`). The page names which one; where it is
/// is decided here alone: MyOrbiter's log folder, or TennoScope's under the data folder the saved
/// settings name (`saved_data_dir`). It waits for the opener's answer, so on a blocking thread,
/// not one of the async runtime's few.
#[tauri::command]
async fn open_log_folder(app: tauri::AppHandle, which: LogFolder) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = log_folder_path(which, applog::dir(), || saved_data_dir(&app))?;
        folder::open(&app, &path)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Where `which` is: MyOrbiter's log folder (`myorbiter`, once its log is open), or TennoScope's
/// first existing log folder under the data folder `data` gives.
fn log_folder_path(which: LogFolder, myorbiter: Option<PathBuf>, data: impl FnOnce() -> Result<PathBuf, String>) -> Result<PathBuf, String> {
    match which {
        LogFolder::Myorbiter => myorbiter.ok_or_else(|| "MyOrbiter's log isn't open, so it has no folder to show".to_string()),
        LogFolder::Tennoscope => tennoscope_log_dir(&data()?).ok_or_else(|| "TennoScope hasn't written a log here yet".to_string()),
    }
}

/// TennoScope's data folder as the saved settings name it (`dataDir`; its default when they name
/// none), checked as a path the page sent is (`data_dir`). Read only: a damaged settings file is an
/// error here, not moved aside (`read_settings` does that, once, as the page starts).
fn saved_data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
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
fn settings_data_dir(bytes: Option<&[u8]>) -> Result<Option<String>, String> {
    let Some(bytes) = bytes else { return Ok(None) };
    let settings: Value = serde_json::from_slice(bytes).map_err(|_| "MyOrbiter's saved settings can't be read".to_string())?;
    Ok(settings.get("dataDir").and_then(Value::as_str).map(str::to_owned))
}

/// Opens a link in the browser (`link::open`): https links to MyOrbiter's sites only, checked here
/// again. On Linux it waits for the opener's answer, so on a blocking thread.
#[tauri::command]
async fn open_link(app: tauri::AppHandle, url: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || link::open(&app, &url)).await.map_err(|e| e.to_string())?
}

// ---------------------------------------------------------------- bug reports

/// The last lines of MyOrbiter's log for a bug report, redacted (applog::tail). Read only when the
/// player opens Report a bug; the page shows them before anything is sent.
#[tauri::command(async)]
fn log_tail(lines: usize) -> Vec<String> {
    applog::tail(lines)
}

/// What a bug report says about this copy: its version and the system it runs on.
#[derive(serde::Serialize)]
struct ReportEnv {
    version: String,
    os: &'static str,
    arch: &'static str,
}

/// The version is the app's (0.2.<build> in a CI build, set through tauri.conf.json), not the
/// crate's, which stays 0.1.0.
#[tauri::command]
fn report_env(app: tauri::AppHandle) -> ReportEnv {
    ReportEnv { version: app.package_info().version.to_string(), os: std::env::consts::OS, arch: std::env::consts::ARCH }
}

/// Sent to the page when the window's X is clicked: it saves what is waiting to be saved (the last
/// 300 ms of changes) and calls `quit`, as Ctrl+Q does.
const QUIT_REQUESTED: &str = "quit-requested";
/// Sent when a contract request waits for warframe.market's 10-a-minute budget: when it goes (unix ms).
const MARKET_SEARCH_WAIT: &str = "market-search-wait";
/// A page that doesn't call `quit` within this (hung, or still loading) is not waited for.
const QUIT_GRACE: Duration = Duration::from_secs(2);

/// The window's X: instead of closing at once, ask the page to save and quit, and quit anyway
/// after `QUIT_GRACE`.
fn on_close_requested(window: &tauri::Window, api: &tauri::CloseRequestApi) {
    use tauri::Emitter;
    use std::sync::atomic::AtomicBool;
    static ASKED: AtomicBool = AtomicBool::new(false);
    api.prevent_close();
    // Clicked again while waiting: the first request and its deadline stand.
    if ASKED.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = window.app_handle().clone();
    if window.emit(QUIT_REQUESTED, ()).is_err() {
        app.exit(0);
        return;
    }
    std::thread::spawn(move || {
        std::thread::sleep(QUIT_GRACE);
        app.exit(0);
    });
}

/// The reward cards a patched TennoScope read off the screen, if it wrote any.
#[tauri::command(async)]
fn reward_cards() -> Option<bridge::ScreenCards> {
    static KEPT: Mutex<Option<bridge::CardsKept>> = Mutex::new(None);
    let dir = bridge::runtime_dir()?;
    let mut kept = KEPT.lock().unwrap_or_else(|e| e.into_inner());
    bridge::read_cards_kept(&dir, kept.get_or_insert_with(Default::default), bridge::read_cards_in)
}

/// MyOrbiter's pick for those cards, for TennoScope's overlay to show.
#[tauri::command(async)]
fn write_reward_pick(pick: Value) -> Result<(), String> {
    bridge::write_pick_in(&bridge::runtime_dir().ok_or("No private folder for the reward pick")?, &pick)
}

/// Sets the riven key ("Ctrl+Shift+R", "F9"…), or none. Pressed anywhere, even in game, it tells the
/// page, which asks TennoScope to read the inventory: a riven waiting for keep-or-take then shows
/// on the overlay. Refused when the key can't be had (taken by another app, or a desktop that
/// doesn't let apps have keys).
#[tauri::command]
fn set_riven_key(app: tauri::AppHandle, key: Option<String>) -> Result<(), String> {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    static HELD: Mutex<Option<String>> = Mutex::new(None);
    let mut held = HELD.lock().map_err(|e| e.to_string())?;
    let wanted = key.as_deref().map(str::trim).filter(|k| !k.is_empty()).map(str::to_owned);
    if *held == wanted {
        return Ok(());
    }
    let shortcuts = app.global_shortcut();
    if let Some(k) = &wanted {
        riven_key_allowed(k)?;
        // The new key first: if it can't be had, the one that worked stays.
        shortcuts.register(k.as_str()).map_err(|e| format!("{k}: {e}"))?;
    }
    if let Some(old) = held.take() {
        let _ = shortcuts.unregister(old.as_str());
    }
    *held = wanted;
    Ok(())
}

/// A key held for MyOrbiter is taken from every app, the game too: never a bare letter the game
/// uses (R reloads), only a function key or a key with Ctrl, Alt, Shift or Super.
fn riven_key_allowed(key: &str) -> Result<(), String> {
    let parts: Vec<String> = key.split('+').map(|p| p.trim().to_ascii_lowercase()).collect();
    let modified = parts.len() > 1 && parts[..parts.len() - 1].iter().all(|p| matches!(p.as_str(), "ctrl" | "control" | "alt" | "option" | "shift" | "super" | "meta" | "cmd" | "command" | "commandorcontrol" | "cmdorctrl"));
    let last = parts.last().map(String::as_str).unwrap_or("");
    let function = last.len() >= 2 && last.starts_with('f') && last[1..].parse::<u8>().is_ok_and(|n| (1..=24).contains(&n));
    if modified || (parts.len() == 1 && function) {
        Ok(())
    } else {
        Err(format!("{key}: use a function key (F9) or a key with Ctrl, Alt, Shift or Super (Ctrl+Shift+R): a bare key would be taken from the game"))
    }
}

/// A riven cycle to show over the game (both rolls, which to keep), for TennoScope's overlay.
#[tauri::command(async)]
fn write_riven_cycle(cycle: Value) -> Result<(), String> {
    bridge::write_riven_in(&bridge::runtime_dir().ok_or("No private folder for the riven overlay")?, &cycle)
}

/// Your overlay settings, for TennoScope: which overlays show and what the reward cards show.
/// Off the main thread: the write waits on the disk (see `write_atomic`). The page sends one at a
/// time (`writeOverlayPrefs` in backend.ts), so an older one can't land after a newer one.
#[tauri::command(async)]
fn write_overlay_prefs(prefs: Value) -> Result<(), String> {
    bridge::write_overlay_in(&bridge::runtime_dir().ok_or("No private folder for the overlay settings")?, &prefs)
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

/// Written whole to a temp file, flushed to disk and renamed (see `write_atomic`), so a crash
/// never leaves half a settings file. The flush waits on the disk, so not on the main thread.
/// `page` is the token `load_settings` gave the page; `rev` numbers the page's saves, since async
/// commands can start out of order.
#[tauri::command]
async fn save_settings(app: tauri::AppHandle, settings: Value, page: u64, rev: u64) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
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

/// The variables MyOrbiter set for its own window at start (see `rendering::apply`),
/// which a TennoScope it starts must not inherit.
static ENV_SET_BY_MYORBITER: std::sync::OnceLock<Vec<&'static str>> = std::sync::OnceLock::new();

/// Held by a test that sets this process's environment (`APPDIR`), so two such tests don't run at once.
#[cfg(test)]
pub(crate) static TEST_ENV: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub(crate) fn env_set_by_myorbiter() -> &'static [&'static str] {
    ENV_SET_BY_MYORBITER.get().map(Vec::as_slice).unwrap_or(&[])
}

/// How WebKitGTK draws the window (rendering.rs): set before anything else starts.
#[cfg(target_os = "linux")]
fn tune_webkit_for_this_machine() {
    let _ = ENV_SET_BY_MYORBITER.set(rendering::apply());
}

/// On a screen smaller than the window's first size (a Steam Deck's 1280×800, a small laptop),
/// the window is fitted to the screen instead of opening past its edges. Once it's on screen: the
/// size only exists then, and by then the window-state plugin has put back the size you left it
/// at, which fits and is kept.
fn fit_first_window(app: &tauri::App) {
    let Some(window) = app.get_webview_window("main") else { return };
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(600));
        let Some(monitor) = window.current_monitor().ok().flatten().or_else(|| window.primary_monitor().ok().flatten()) else { return };
        let scale = monitor.scale_factor();
        let screen = monitor.size().to_logical::<f64>(scale);
        let Ok(size) = window.outer_size() else { return };
        let size = size.to_logical::<f64>(scale);
        if size.width > screen.width + 1.0 || size.height > screen.height + 1.0 {
            // Sized to the screen first: maximising is up to the window manager, and not every
            // session has one that does it.
            let _ = window.set_size(tauri::LogicalSize::new(size.width.min(screen.width), size.height.min(screen.height)));
            let _ = window.set_position(tauri::LogicalPosition::new(0.0, 0.0));
            let _ = window.maximize();
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // For Record timings: when the process got going, if the system can't say when it started.
    timing::mark_run_start();
    // Before anything opens the app's folders: the ones under the old identifier are copied over once.
    datamove::run();
    #[cfg(target_os = "linux")]
    tune_webkit_for_this_machine();

    tauri::Builder::default()
        // First, so a second launch only brings the open window forward and exits.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_opener::init())
        // Native file and message dialogs, opened only from Rust: the page has no dialog
        // permission (capabilities/default.json).
        .plugin(tauri_plugin_dialog::init())
        // Updates (updates.rs), and the restart that follows one.
        .plugin(updates::plugin())
        .plugin(tauri_plugin_process::init())
        // The riven key (see `set_riven_key`): pressed in game, the page asks TennoScope to read the inventory.
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        let _ = app.emit("riven-key", ());
                    }
                })
                .build(),
        )
        .manage(Mutex::new(LogFollower::default()))
        .manage(presence::Presence::default())
        .manage(feed::Feed::default())
        .manage(updates::Pending::default())
        .manage({
            let c = companion::Companion::default();
            c.adopt();
            c
        })
        .setup(|app| {
            // First, so nothing can go out naming another version.
            set_version(app.package_info().version.to_string());
            if let Ok(dir) = app.path().app_log_dir() {
                applog::init(&dir);
            }
            datamove::log_outcome();
            log::info!(target: "myorbiter::app", "MyOrbiter {} started on {} {}", app.package_info().version, std::env::consts::OS, std::env::consts::ARCH);
            // Once a start: every request and connection then fails with these words.
            if let Some(why) = proxy_problem() {
                log::warn!(target: "myorbiter::app", "{why}");
            }
            rendering::started();
            // Ctrl+C in a terminal, logout, `kill`: close the TennoScope MyOrbiter started, then exit
            // (Ctrl+Q and the window's X go through `quit` and RunEvent::Exit below instead).
            #[cfg(unix)]
            {
                use signal_hook::consts::{SIGHUP, SIGINT, SIGTERM};
                if let Ok(mut signals) = signal_hook::iterator::Signals::new([SIGINT, SIGTERM, SIGHUP]) {
                    let handle = app.handle().clone();
                    std::thread::spawn(move || {
                        if signals.forever().next().is_some() {
                            rendering::stood_up();
                            handle.state::<presence::Presence>().close();
                            handle.state::<companion::Companion>().stop();
                            std::process::exit(0);
                        }
                    });
                }
            }
            let config = app.path().app_config_dir()?;
            // Before TennoScope is started: the relic tables its reward reader should go by, from
            // the last read (the page reads them again later and writes them anew if they changed).
            if let (Some(rt), Some(data)) = (bridge::runtime_dir(), relicdata::cached(&config)) {
                if let Err(e) = bridge::write_relics_in(&rt, &data) {
                    log::warn!(target: "myorbiter::relics", "writing the cached drop tables for TennoScope failed: {e}");
                }
            }
            app.manage(market::Client::new(market::TokenStore::new(&config)));
            // A riven search waiting for warframe.market's contract budget: the page says so on the
            // control that asked, until the time given (unix ms).
            let handle = app.handle().clone();
            market::on_contract_wait(move |until| {
                let _ = handle.emit(MARKET_SEARCH_WAIT, until);
            });
            // The TennoScope this build carries, if it carries one (release builds do).
            let bundled = app.path().resource_dir().ok().map(|d| d.join(companion::BUNDLED));
            app.state::<companion::Companion>().set_bundled(bundled);
            // The program chosen in Settings' file dialog, kept beside the settings.
            app.state::<companion::Companion>().load_custom(config.join("tennoscope-program"));
            fit_first_window(app);
            updates::setup(app.handle());
            Ok(())
        })
        // Item artwork, cached locally (see images.rs). Fetches run off the main thread.
        .register_asynchronous_uri_scheme_protocol("img", |ctx, request, responder| {
            let cache = ctx
                .app_handle()
                .path()
                .app_cache_dir()
                .map(|d| d.join("img"))
                .unwrap_or_else(|_| std::env::temp_dir().join("myorbiter-img"));
            let path = request.uri().path().to_string();
            // The blocking pool reuses its threads (and caps them), where a thread per image
            // would start hundreds at once for a long table.
            tauri::async_runtime::spawn_blocking(move || responder.respond(images::respond(&cache, &path)));
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                on_close_requested(window, api);
            }
        })
        .invoke_handler(tauri::generate_handler![
            tennoscope_status,
            tennoscope_choose_program,
            tennoscope_forget_program,
            tennoscope_start,
            tennoscope_show,
            tennoscope_ask,
            log_line,
            log_folders,
            open_log_folder,
            open_link,
            log_tail,
            report_env,
            proxy_problem,
            tennoscope_failure,
            reward_cards,
            notify,
            quit,
            presence_state,
            presence_set,
            write_reward_pick,
            write_overlay_prefs,
            write_riven_cycle,
            set_riven_key,
            default_data_dir,
            market_platform,
            ptrace_scope,
            load_collection,
            load_catalogs,
            data_stamp,
            worldstate,
            relic_data,
            recipe_data,
            export_file,
            discord_post,
            discord_confirm,
            discord_forget,
            load_settings,
            save_settings,
            mission_state,
            warframe_window_mode,
            tennoscope_opaque_overlay,
            reward_screens,
            market_account,
            market_sign_in,
            market_use_token,
            market_sign_out,
            market_items,
            market_my_orders,
            market_riven_meta,
            nox_item_builds,
            nox_build,
            nox_decode_code,
            market_riven_auctions,
            saved_read,
            saved_write,
            market_order_book,
            market_user,
            market_closed_orders,
            market_chats,
            market_my_auctions,
            market_create_auction,
            market_update_auction,
            market_close_auction,
            market_item_history,
            market_feed,
            market_feed_state,
            market_my_review,
            market_give_rep,
            market_create,
            market_update,
            market_close,
            market_delete,
            updates::updates_info,
            updates::updates_check,
            updates::updates_install,
            rendering::rendering_state,
            rendering::set_compat_rendering,
            rendering::set_dmabuf_rendering,
            timing::timing_env,
            timing::timing_save_report
        ])
        .build(updates::context(tauri::generate_context!()))
        .expect("error while starting MyOrbiter")
        .run(|app, event| {
            // Closing MyOrbiter closes the TennoScope it started (never one you started yourself).
            // On Windows this also runs inside WM_ENDSESSION while the session ends (tao exits the
            // loop there): nothing here may start a program, which would fail with 0xc0000142.
            if let tauri::RunEvent::Exit = event {
                rendering::stood_up();
                // Quitting closes the status connection: warframe.market then shows you offline.
                app.state::<presence::Presence>().close();
                app.state::<companion::Companion>().stop();
            }
        });
}

/// A server on 127.0.0.1 that answers one request, for tests that look at what MyOrbiter sends.
/// Nothing leaves the machine.
#[cfg(test)]
pub(crate) mod test_http {
    use std::io::{Read, Write};

    /// Listens on a free port; `answer` is the JSON body of the reply. Gives the address
    /// (`http://127.0.0.1:<port>`) and a handle that yields the request's head (request line and
    /// headers) once it has been answered.
    pub fn serve_once(answer: &'static str) -> (String, std::thread::JoinHandle<String>) {
        serve_status("200 OK", answer)
    }

    /// `serve_once`, with `status` ("429 Too Many Requests") as the reply's status.
    pub fn serve_status(status: &'static str, answer: &'static str) -> (String, std::thread::JoinHandle<String>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("a local port");
        let addr = format!("http://{}", listener.local_addr().expect("its address"));
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("a request");
            stream.set_read_timeout(Some(std::time::Duration::from_secs(10))).ok();
            let mut seen = Vec::new();
            let mut buf = [0u8; 4096];
            while !seen.windows(4).any(|w| w == b"\r\n\r\n") {
                match stream.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => seen.extend_from_slice(&buf[..n]),
                }
            }
            let end = seen.windows(4).position(|w| w == b"\r\n\r\n").map_or(seen.len(), |i| i);
            let head = String::from_utf8_lossy(&seen[..end]).into_owned();
            // Whatever body came with it is read too, so the reply never meets a half-sent request.
            let wanted = header(&head, "content-length").and_then(|v| v.parse::<usize>().ok()).unwrap_or(0);
            let mut body = seen.len().saturating_sub(end + 4);
            while body < wanted {
                match stream.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => body += n,
                }
            }
            let reply = format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{answer}", answer.len());
            let _ = stream.write_all(reply.as_bytes());
            head
        });
        (addr, handle)
    }

    /// Listens on a free port and answers one request with a body of `size` bytes that is JSON
    /// (`{}`) after as many spaces as it takes, sent as it goes: an answer as large as wanted that
    /// costs the server no memory. Gives the address (`http://127.0.0.1:<port>`).
    pub fn serve_padded(size: usize) -> String {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("a local port");
        let addr = format!("http://{}", listener.local_addr().expect("its address"));
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("a request");
            stream.set_read_timeout(Some(std::time::Duration::from_secs(10))).ok();
            let mut seen = Vec::new();
            let mut buf = [0u8; 4096];
            while !seen.windows(4).any(|w| w == b"\r\n\r\n") {
                match stream.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => seen.extend_from_slice(&buf[..n]),
                }
            }
            let head = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {size}\r\nConnection: close\r\n\r\n");
            if stream.write_all(head.as_bytes()).is_err() {
                return;
            }
            let spaces = vec![b' '; 1 << 16];
            let mut left = size - 2;
            while left > 0 {
                let n = left.min(spaces.len());
                // The reader may stop listening once it has had enough: then so does this.
                if stream.write_all(&spaces[..n]).is_err() {
                    return;
                }
                left -= n;
            }
            let _ = stream.write_all(b"{}");
        });
        addr
    }

    /// A header's value in a request head, its name in any case. Sent twice is a failure.
    pub fn header(head: &str, name: &str) -> Option<String> {
        let found: Vec<String> = head
            .lines()
            .skip(1)
            .filter_map(|l| {
                let (n, v) = l.split_once(':')?;
                n.trim().eq_ignore_ascii_case(name).then(|| v.trim().to_string())
            })
            .collect();
        assert!(found.len() <= 1, "{name} sent {} times: {head}", found.len());
        found.into_iter().next()
    }
}

#[cfg(test)]
mod tests {

    /// A worldstate answer larger than `MAX_BODY` ends in an error (then the game's own worldstate
    /// is read), not in a read of all of it. Against a server on this machine.
    #[test]
    fn a_worldstate_answer_over_the_limit_is_refused() {
        let addr = test_http::serve_padded(MAX_BODY as usize + 2);
        assert!(matches!(get_json_at(&addr), Err(Unavailable::Refused)));
        let (addr, served) = test_http::serve_once(r#"{"fissures": []}"#);
        assert!(matches!(get_json_at(&addr), Ok(v) if v["fissures"].is_array()));
        served.join().unwrap();
    }

    #[test]
    fn a_game_log_passed_over_for_its_owner_is_said_once() {
        let line = passed_over_line(0, 1).expect("said when it happens");
        assert!(line.contains("another user") && !line.contains('/'), "{line}");
        // Whose: the log file's owner, not the library's.
        assert_eq!(line, "passed over 1 EE.log in a Steam library: the log file belongs to another user than the one MyOrbiter runs as");
        assert_eq!(passed_over_line(1, 1), None, "not again on the next look");
        assert!(passed_over_line(1, 2).is_some(), "again when the number changes");
        assert_eq!(passed_over_line(1, 0), None);
        assert_eq!(passed_over_line(0, 0), None);
    }

    #[test]
    fn the_riven_key_is_a_function_key_or_has_a_modifier() {
        for ok in ["F9", "f12", "Ctrl+Shift+R", "Alt+K", "Super+F1", "CmdOrCtrl+R"] {
            assert!(riven_key_allowed(ok).is_ok(), "{ok}");
        }
        for bad in ["R", "Space", "F25", "Ctrl", "Shift+Foo+R"] {
            assert!(riven_key_allowed(bad).is_err(), "{bad}");
        }
    }

    use super::*;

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
    fn every_pick_up_of_tennoscope_s_data_says_what_it_took_in_or_why_not() {
        use myorbiter_data::{Collection, DataError};
        let none = Collection { observed_at: None, inventory: vec![], prices: serde_json::Value::Null, catalog_rev: None };
        assert_eq!(pickup_line(&Ok(none)), (false, "TennoScope's data is there, with no inventory read yet".to_string()));
        let missing = pickup_line(&Err(DataError::MissingFile(PathBuf::from("/data/catalog/catalog-generation.json"))));
        assert!(!missing.0 && missing.1.starts_with("no inventory picked up: not found at"), "{missing:?}");
        let broken = pickup_line(&Err(DataError::Io { path: PathBuf::from("/data/tennoscope.sqlite3"), source: std::io::Error::other("locked") }));
        assert!(broken.0, "a file that can't be read is a warning: {broken:?}");
        let read = Collection { observed_at: Some(1_793_654_900), inventory: vec![], prices: serde_json::Value::Null, catalog_rev: None };
        assert_eq!(pickup_line(&Ok(read)).1, "picked up TennoScope's inventory: 0 entries, read [2026-11-02][21:28:20]");
    }

    /// The page names a log folder; it can't name a path. Only the two names pass, and TennoScope's
    /// folder comes from the saved settings, never from the page.
    #[test]
    fn a_log_folder_is_named_never_given_as_a_path() {
        assert_eq!(serde_json::from_str::<LogFolder>("\"myorbiter\"").unwrap(), LogFolder::Myorbiter);
        assert_eq!(serde_json::from_str::<LogFolder>("\"tennoscope\"").unwrap(), LogFolder::Tennoscope);
        for stray in ["\"/etc\"", "\"/home/user\"", "\"../../etc\"", "\"C:\\\\Windows\"", "\"MyOrbiter\"", "\"\"", "null", "{\"dir\":\"/etc\"}"] {
            assert!(serde_json::from_str::<LogFolder>(stray).is_err(), "{stray} refused");
        }
        // The command's arguments are the window's handle and the name: no folder from the page.
        let src = include_str!("lib.rs");
        let sig = src.split("async fn open_log_folder(").nth(1).unwrap().split(')').next().unwrap();
        assert_eq!(sig, "app: tauri::AppHandle, which: LogFolder");

        let base = std::env::temp_dir().join(format!("myorbiter-logs-{}", std::process::id()));
        let logs = myorbiter_data::reward_log::reward_log_dirs(&base).into_iter().next().unwrap();
        fs::create_dir_all(&logs).unwrap();
        let mine = base.join("myorbiter-log");
        assert_eq!(log_folder_path(LogFolder::Myorbiter, Some(mine.clone()), || panic!("not read for MyOrbiter's")), Ok(mine));
        assert_eq!(log_folder_path(LogFolder::Tennoscope, None, || Ok(base.clone())), Ok(logs));
        assert!(log_folder_path(LogFolder::Myorbiter, None, || Ok(base.clone())).is_err());
        assert_eq!(log_folder_path(LogFolder::Tennoscope, None, || Err("unreadable settings".into())), Err("unreadable settings".into()), "the settings' error is the answer");
        fs::remove_dir_all(&base).unwrap();

        // The saved settings' data folder, checked as any path is: a relative one is refused.
        assert_eq!(settings_data_dir(None), Ok(None));
        assert_eq!(settings_data_dir(Some(br#"{"dataDir":"/home/user/TennoScope"}"#)), Ok(Some("/home/user/TennoScope".into())));
        assert_eq!(settings_data_dir(Some(br#"{"tab":"home"}"#)), Ok(None));
        assert!(settings_data_dir(Some(b"{damaged")).is_err());
        assert!(data_dir(settings_data_dir(Some(br#"{"dataDir":"../../etc"}"#)).unwrap()).is_err());
    }

    #[test]
    fn the_user_agent_names_myorbiter_its_version_and_its_home() {
        assert_eq!(user_agent_for("0.2.101"), "MyOrbiter/0.2.101 (+https://github.com/ShezissSnake/myorbiter)");
        assert_eq!(user_agent(), format!("MyOrbiter/{} (+https://github.com/ShezissSnake/myorbiter)", version()));
        // The updater's first address is this same repository's releases.
        assert_eq!(REPO_URL, format!("https://github.com/{}", crate::updates::GITHUB_REPO));
    }

    #[test]
    fn every_request_carries_the_user_agent() {
        let (addr, served) = test_http::serve_once("{}");
        request("GET", &format!("{addr}/x")).call().expect("answered");
        let head = served.join().unwrap();
        assert_eq!(test_http::header(&head, "user-agent"), Some(user_agent()), "{head}");
    }

    /// A listener on 127.0.0.1 that answers `reply` to every connection for 3 s, and gives the
    /// heads of the requests it got.
    fn answering(reply: String) -> (u16, std::thread::JoinHandle<Vec<String>>) {
        use std::io::{Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        l.set_nonblocking(true).unwrap();
        let h = std::thread::spawn(move || {
            let mut seen = Vec::new();
            let end = Instant::now() + Duration::from_secs(3);
            while Instant::now() < end {
                match l.accept() {
                    Ok((mut s, _)) => {
                        s.set_nonblocking(false).unwrap();
                        s.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
                        let mut buf = [0u8; 4096];
                        let n = s.read(&mut buf).unwrap_or(0);
                        seen.push(String::from_utf8_lossy(&buf[..n]).into_owned());
                        let _ = s.write_all(reply.as_bytes());
                    }
                    Err(_) => std::thread::sleep(Duration::from_millis(10)),
                }
            }
            seen
        });
        (port, h)
    }

    /// A redirect to another host (here another port) is not followed, so a request carrying
    /// warframe.market's sign-in never reaches that host at all; it ends as an error with the
    /// redirect's status. The same goes for one back to the same host.
    #[test]
    fn redirects_are_not_followed() {
        let (b, at_b) = answering("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok".into());
        let (a, at_a) = answering(format!("HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:{b}/elsewhere\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"));
        let r = request("GET", &format!("http://127.0.0.1:{a}/start")).set("Authorization", "Bearer example-token").call();
        let ended = match r {
            Err(ureq::Error::Status(code, _)) => Some(code),
            _ => None,
        };
        let (sa, sb) = (at_a.join().unwrap(), at_b.join().unwrap());
        assert!(sb.is_empty() && sa.len() == 1 && ended == Some(302), "A saw {sa:?}; B saw {sb:?}; the call ended {ended:?}");

        let (c, at_c) = answering("HTTP/1.1 301 Moved Permanently\r\nLocation: /again\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into());
        let r = request("GET", &format!("http://127.0.0.1:{c}/start")).call();
        assert!(matches!(r, Err(ureq::Error::Status(301, _))));
        assert_eq!(at_c.join().unwrap().len(), 1, "asked once, not again at /again");
    }

    #[test]
    fn a_redirect_is_logged_by_its_hosts_only() {
        assert_eq!(host_of("https://discord.com/api/webhooks/1/secret"), "discord.com");
        assert_eq!(host_of("http://127.0.0.1:8080?x=1"), "127.0.0.1:8080");
        assert_eq!(host_of("https://user:pass@example.com/x"), "example.com");
        assert_eq!(host_of("/relative/path"), "");
    }

    /// The one redirect followed is cdn.warframestat.us's on to raw.githubusercontent.com, over
    /// https: not another host, scheme, port or user name, not the other way round.
    #[test]
    fn only_the_listed_redirect_is_followed() {
        let ok = |url: &str, location: &str| redirect_listed(REDIRECTS_FOLLOWED, url, location);
        let cdn = "https://cdn.warframestat.us/img/ash.png";
        assert!(ok(cdn, "https://raw.githubusercontent.com/wfcd/warframe-items/master/data/img/ash.png"));
        assert!(ok("https://CDN.warframestat.us/img/ash.png", "https://raw.githubusercontent.com/x"));
        for elsewhere in [
            "http://raw.githubusercontent.com/x",
            "https://raw.githubusercontent.com:8443/x",
            "https://raw.githubusercontent.com@example.invalid/x",
            "https://raw.githubusercontent.com.example.invalid/x",
            "https://example.invalid/x",
            "/img/ash.png",
            "",
        ] {
            assert!(!ok(cdn, elsewhere), "{elsewhere}");
        }
        assert!(!ok("https://raw.githubusercontent.com/x", "https://cdn.warframestat.us/img/ash.png"));
        assert!(!ok("https://api.warframestat.us/pc", "https://raw.githubusercontent.com/x"));
        assert!(!ok("http://cdn.warframestat.us/img/ash.png", "https://raw.githubusercontent.com/x"));
        assert_eq!(header_case("user-agent"), "User-Agent");
        assert_eq!(header_case("accept-language"), "Accept-Language");
    }

    /// The agent takes the route the sockets take (`presence::route_from`): a proxy set that can't
    /// be used stops every request, with the reason, before anything is sent; a usable one is
    /// asked; an empty value is no proxy.
    #[test]
    fn the_agent_stops_on_a_proxy_set_that_cant_be_used() {
        let only = |name: &'static str, value: &'static str| move |n: &str| (n == name).then(|| value.to_string());
        // Each request's time limit: a refusal that broke reaches the listener below, which never
        // answers, and fails the test here instead of hanging the run.
        const LIMIT: Duration = Duration::from_secs(5);
        // A listener on 127.0.0.1 the request would reach if it went straight.
        let target = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        target.set_nonblocking(true).unwrap();
        let url = format!("http://{}/x", target.local_addr().unwrap());
        for (name, value, words) in [
            ("HTTPS_PROXY", "https://user:secret@127.0.0.1:1", "HTTPS_PROXY is set to an https:// proxy"),
            ("ALL_PROXY", "socks5h://127.0.0.1:1", "ALL_PROXY is set to a SOCKS proxy"),
            ("HTTP_PROXY", "127.0.0.1:notaport", "HTTP_PROXY is set to an address MyOrbiter can't read"),
        ] {
            let agent = agent_for(&presence::route_from(only(name, value)));
            let e = agent.get(&url).timeout(LIMIT).call().err().map(|e| e.to_string()).unwrap_or_default();
            assert!(e.contains(words) && e.contains("only an http:// proxy works") && !e.contains("secret"), "{value}: {e}");
            assert!(target.accept().is_err(), "{value}: nothing went straight");
        }
        // Empty: no proxy, straight to the address.
        let (straight, seen) = test_http::serve_once("{}");
        assert!(agent_for(&presence::route_from(only("HTTPS_PROXY", ""))).get(&format!("{straight}/x")).timeout(LIMIT).call().is_ok());
        assert!(seen.join().unwrap().starts_with("GET /x HTTP/1.1"));
        // A usable one is asked for the address, by name: nothing looks the name up here.
        let (proxy, seen) = test_http::serve_once("{}");
        let proxy: &'static str = proxy.leak();
        assert!(agent_for(&presence::route_from(only("http_proxy", proxy))).get("http://myorbiter-proxy-test.invalid/x").timeout(LIMIT).call().is_ok());
        assert!(seen.join().unwrap().starts_with("GET http://myorbiter-proxy-test.invalid/x HTTP/1.1"));
    }

    /// An agent like `http_agent`'s, following the redirects `followed` names (127.0.0.1 ones here).
    fn agent_following(followed: Vec<(String, String)>) -> ureq::Agent {
        let pairs: Vec<(&'static str, &'static str)> = followed.into_iter().map(|(a, b)| (&*a.leak(), &*b.leak())).collect();
        ureq::AgentBuilder::new().try_proxy_from_env(false).redirects(0).middleware(redirect_policy(pairs.leak())).build()
    }

    /// A listed redirect is asked once at its new address, with the same User-Agent and without
    /// the sign-in; what that address answers is the answer, a 404 included. A further redirect
    /// from there, or one the list doesn't name, is not followed.
    #[test]
    fn a_listed_redirect_is_followed_once_without_the_sign_in() {
        let moved = |to: String| format!("HTTP/1.1 301 Moved Permanently\r\nLocation: {to}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        let ask = |agent: &ureq::Agent, url: String| agent.get(&url).set("User-Agent", "Example/1").set("Authorization", "Bearer example-token").call();
        let status = |r: Result<ureq::Response, ureq::Error>| match r {
            Ok(resp) => (resp.status(), resp.into_string().unwrap_or_default()),
            Err(ureq::Error::Status(code, _)) => (code, String::new()),
            Err(e) => panic!("{e}"),
        };

        // Followed: B's answer is the answer, asked once, without the Authorization header.
        let (b, at_b) = answering("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok".into());
        let (a, at_a) = answering(moved(format!("http://127.0.0.1:{b}/img/x.png")));
        let agent = agent_following(vec![(format!("http://127.0.0.1:{a}/"), format!("http://127.0.0.1:{b}/"))]);
        assert_eq!(status(ask(&agent, format!("http://127.0.0.1:{a}/img/x.png"))), (200, "ok".to_string()));
        let (sa, sb) = (at_a.join().unwrap(), at_b.join().unwrap());
        assert!(sa.len() == 1 && sb.len() == 1 && sb[0].starts_with("GET /img/x.png "), "A saw {sa:?}; B saw {sb:?}");
        assert_eq!(test_http::header(&sb[0], "user-agent").as_deref(), Some("Example/1"));
        assert_eq!(test_http::header(&sb[0], "authorization"), None, "{}", sb[0]);

        // A 404 at the new address stays a 404.
        let (b, at_b) = answering("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into());
        let (a, _) = answering(moved(format!("http://127.0.0.1:{b}/gone.png")));
        let agent = agent_following(vec![(format!("http://127.0.0.1:{a}/"), format!("http://127.0.0.1:{b}/"))]);
        assert_eq!(status(ask(&agent, format!("http://127.0.0.1:{a}/gone.png"))).0, 404);
        assert_eq!(at_b.join().unwrap().len(), 1);

        // B redirecting again (to C), or A to an address the list doesn't name: not followed.
        let (c, at_c) = answering("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok".into());
        let (b, at_b) = answering(moved(format!("http://127.0.0.1:{c}/x")));
        let (a, _) = answering(moved(format!("http://127.0.0.1:{b}/x")));
        let (d, _) = answering(moved(format!("http://127.0.0.1:{c}/x")));
        let agent = agent_following(vec![(format!("http://127.0.0.1:{a}/"), format!("http://127.0.0.1:{b}/"))]);
        assert_eq!(status(ask(&agent, format!("http://127.0.0.1:{a}/x"))).0, 301);
        assert_eq!(status(ask(&agent, format!("http://127.0.0.1:{d}/x"))).0, 301);
        assert_eq!(at_b.join().unwrap().len(), 1, "B asked once, by A's redirect");
        assert!(at_c.join().unwrap().is_empty(), "C never asked");
    }

    /// Every request goes through `request` (and every warframe.market socket through
    /// `market::socket_request`), which set the User-Agent: a request built any other way fails
    /// here, so none can go out without it.
    #[test]
    fn no_request_is_built_around_the_user_agent() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut files = Vec::new();
        let mut todo = vec![dir.clone()];
        while let Some(d) = todo.pop() {
            for entry in fs::read_dir(&d).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    todo.push(path);
                } else if path.extension().is_some_and(|e| e == "rs") {
                    files.push(path);
                }
            }
        }
        assert!(files.len() > 10, "found the sources in {}", dir.display());
        let count = |text: &str, what: &str| text.matches(what).count();
        for path in files {
            let all = fs::read_to_string(&path).unwrap();
            // The code, without its test modules (everything else is scanned, test-only
            // functions too). Names in any case: "user-agent" is the same header.
            let code = without_test_modules(&all).to_ascii_lowercase();
            let code = code.as_str();
            let name = path.strip_prefix(&dir).unwrap().to_string_lossy().replace('\\', "/");
            let at = |what: &str, allowed: usize| {
                assert_eq!(count(code, what), allowed, "{name}: `{what}` outside the request helpers");
            };
            match name.as_str() {
                // `fn http_agent()` and its one use, in `request`; the one agent built.
                "lib.rs" => {
                    at("http_agent()", 2);
                    at("agentbuilder", 1);
                    at("\"user-agent\"", 1);
                }
                "market.rs" => {
                    at("http_agent()", 0);
                    at("into_client_request", 1);
                    at("\"user-agent\"", 1);
                }
                // Nox's Frame names MyOrbiter its own way (never warframe.market's address).
                "noxsframe.rs" => {
                    at("http_agent()", 0);
                    at("into_client_request", 0);
                    at("\"user-agent\"", 1);
                    at("warframe.market", 0);
                }
                // A new install's or a following install's read of the first update address goes
                // through `request` and names itself as the updater plugin does (`first_read`),
                // once.
                "updates.rs" => {
                    at("http_agent()", 0);
                    at("into_client_request", 0);
                    at("\"user-agent\"", 1);
                }
                _ => {
                    at("http_agent()", 0);
                    at("into_client_request", 0);
                    at("\"user-agent\"", 0);
                }
            }
            // `presence::connect` opens a socket from a request it's given (market::socket_request).
            at("client_tls", usize::from(name == "presence.rs"));
            if name != "lib.rs" {
                at("agentbuilder", 0);
            }
            for what in [
                "ureq::get(",
                "ureq::post(",
                "ureq::put(",
                "ureq::patch(",
                "ureq::delete(",
                "ureq::head(",
                "ureq::request(",
                "ureq::request_url(",
                "ureq::agent(",
                "ureq::builder(",
                "agent::new(",
                "use ureq::{",
                "request::builder(",
                "tungstenite::connect(",
                "tungstenite::client::connect",
                "tungstenite::client::client(",
                "reqwest::",
                "hyper::",
                "isahc",
                "curl::",
            ] {
                at(what, 0);
            }
        }
    }

    /// `src` without its `#[cfg(test)] mod` blocks (the braces in the tests' strings pair up; the
    /// ones here are written as escapes, so this module's own braces do too).
    fn without_test_modules(src: &str) -> String {
        let mut out = String::with_capacity(src.len());
        let mut rest = src;
        while let Some(at) = rest.find("#[cfg(test)]") {
            let after = &rest[at + "#[cfg(test)]".len()..];
            let item = after.trim_start();
            let is_mod = item.starts_with("mod ") || item.starts_with("pub mod ") || item.starts_with("pub(crate) mod ");
            out.push_str(&rest[..at]);
            if !is_mod {
                out.push_str("#[cfg(test)]");
                rest = after;
                continue;
            }
            let open = after.find('\x7b').expect("a module body");
            let mut depth = 0usize;
            let mut end = after.len();
            for (i, c) in after[open..].char_indices() {
                match c {
                    '\x7b' => depth += 1,
                    '\x7d' => {
                        depth -= 1;
                        if depth == 0 {
                            end = open + i + 1;
                            break;
                        }
                    }
                    _ => {}
                }
            }
            rest = &after[end..];
        }
        out.push_str(rest);
        out
    }

    #[test]
    fn only_an_emptied_discord_field_removes_the_kept_address() {
        let dir = std::env::temp_dir().join(format!("myorbiter-discord-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join(DISCORD_FILE);
        let url = "https://discord.com/api/webhooks/1/token";
        fs::write(&file, url).unwrap();
        // An address in the field, the same, another or not a webhook at all: the file stays.
        for field in [url, "https://discord.com/api/webhooks/2/other", "not an address"] {
            assert!(!forget_discord_address(&dir, field).unwrap());
            assert_eq!(fs::read_to_string(&file).unwrap(), url);
        }
        // Emptied (blank counts as empty): the file goes.
        assert!(forget_discord_address(&dir, "  ").unwrap());
        assert!(!file.exists());
        // Emptied again with nothing kept: no error.
        assert!(!forget_discord_address(&dir, "").unwrap());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_discord_webhooks() {
        assert!(discord_webhook("https://discord.com/api/webhooks/123456/abc_DEF-9"));
        assert!(!discord_webhook("https://discord.com/api/webhooks/123456/"));
        assert!(!discord_webhook("https://evil.example/api/webhooks/1/x"));
        assert!(!discord_webhook("https://discord.com/api/webhooks/12a/x"));
        assert!(!discord_webhook("https://discord.com.evil.example/api/webhooks/1/x"));
    }

    #[test]
    fn only_a_confirmed_discord_address_is_posted_to_and_after_a_no_nothing_new_is_asked() {
        let a = "https://discord.com/api/webhooks/1/aaa";
        let b = "https://discord.com/api/webhooks/2/bbb";
        let c = "https://discord.com/api/webhooks/3/ccc";
        // Nothing confirmed yet: ask.
        assert_eq!(discord_address(None, false, a), DiscordAddress::Ask);
        assert_eq!(discord_address(Some(""), false, a), DiscordAddress::Ask);
        // Confirmed: posted to without asking. Another address, even one a page saved: ask.
        assert_eq!(discord_address(Some(a), false, a), DiscordAddress::Kept);
        assert_eq!(discord_address(Some(a), false, b), DiscordAddress::Ask);
        // After a no, until MyOrbiter restarts: no new address is asked about, whichever it is, and
        // the confirmed one still goes through.
        assert_eq!(discord_address(Some(a), true, b), DiscordAddress::Declined);
        assert_eq!(discord_address(Some(a), true, c), DiscordAddress::Declined);
        assert_eq!(discord_address(Some(a), true, a), DiscordAddress::Kept);
    }

    #[test]
    fn export_dates() {
        assert_eq!(civil_day(0), "1970-01-01");
        assert_eq!(civil_day(20_758), "2026-11-01");
        assert_eq!(civil_day(19_782), "2024-02-29");
        assert!(is_day("2026-11-02"));
        assert!(!is_day("2026-11-2") && !is_day("../../x.csv") && !is_day("2026/11/02"));
    }

    /// A file on a disk with room for `room` more bytes.
    struct FillsUp {
        file: fs::File,
        room: usize,
    }

    impl std::io::Write for FillsUp {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            if self.room == 0 {
                return Err(std::io::Error::new(std::io::ErrorKind::StorageFull, "no space left on device"));
            }
            let n = self.file.write(&buf[..buf.len().min(self.room)])?;
            self.room -= n;
            Ok(n)
        }
        fn flush(&mut self) -> std::io::Result<()> {
            self.file.flush()
        }
    }

    #[test]
    fn an_export_that_fills_the_disk_leaves_no_half_file() {
        let dir = std::env::temp_dir().join(format!("myorbiter-export-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let text = "item,price\n".repeat(1000);

        let path = dir.join("myorbiter-sales-2026-11-02.csv");
        let file = fs::OpenOptions::new().write(true).create_new(true).open(&path).unwrap();
        let err = write_whole(&path, FillsUp { file, room: 4096 }, text.as_bytes()).unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::StorageFull);
        assert!(!path.exists(), "the half-written file is removed");

        let path = dir.join("myorbiter-sales-2026-11-02-2.csv");
        let file = fs::OpenOptions::new().write(true).create_new(true).open(&path).unwrap();
        write_whole(&path, file, text.as_bytes()).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), text, "a whole one stays");
        let _ = fs::remove_dir_all(&dir);
    }

    /// An export names trade partners, as the log does: only the player can read it, as the log.
    #[cfg(unix)]
    #[test]
    fn an_export_is_readable_by_the_player_only() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("myorbiter-export-mode-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("myorbiter-trades-2026-11-02.csv");
        let file = create_export(&path).unwrap();
        write_whole(&path, file, b"date,partner\n").unwrap();
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        // Never over a file already there.
        assert_eq!(create_export(&path).unwrap_err().kind(), std::io::ErrorKind::AlreadyExists);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn page_paths_are_checked() {
        let abs = if cfg!(windows) { "C:\\Users\\me\\data" } else { "/home/me/data" };
        assert!(data_dir(Some(abs.into())).is_ok());
        assert!(data_dir(Some("relative/dir".into())).is_err());
        assert!(data_dir(Some(format!("{abs}/../../etc"))).is_err());
        assert!(data_dir(Some("  ".into())).is_ok() || std::env::var_os("HOME").is_none(), "empty: TennoScope's own folder");
        let log = if cfg!(windows) { "C:\\Users\\me\\AppData\\Local\\Warframe\\EE.log" } else { "/home/me/.steam/Warframe/EE.log" };
        assert_eq!(ee_log_from(Some(log.into())), Ok(Some(PathBuf::from(log))));
        assert_eq!(ee_log_from(Some(log.replace("EE.log", "ee.LOG"))).map(|p| p.is_some()), Ok(true));
        assert!(ee_log_from(Some(log.replace("EE.log", "id_rsa"))).is_err(), "only a file named EE.log");
        assert!(ee_log_from(Some("EE.log".into())).is_err());
        assert_eq!(ee_log_from(None), Ok(None));
        assert_eq!(ee_log_from(Some(String::new())), Ok(None));
    }

    #[test]
    fn stops_asking_for_parts_once_the_api_cant_be_reached() {
        let mut asked = Vec::new();
        let out = each_part(|p| { asked.push(p.to_string()); Err(Unavailable::Unreachable) }, true);
        assert_eq!(asked, ["fissures"], "the first unreachable part ends the asking");
        assert_eq!(out.len(), WORLDSTATE_PARTS.len());
        assert!(out.values().all(Value::is_null));

        let mut asked = 0;
        let out = each_part(|_| { asked += 1; Err(Unavailable::Unreachable) }, false);
        assert_eq!(asked, 0, "the whole worldstate couldn't be reached: no part is asked");
        assert!(out.len() == WORLDSTATE_PARTS.len() && out.values().all(Value::is_null));

        // A part the API refuses (a 404) says nothing about the others.
        let mut asked = 0;
        let out = each_part(|p| { asked += 1; if p == "fissures" { Err(Unavailable::Refused) } else { Ok(Value::Bool(true)) } }, true);
        assert_eq!(asked, WORLDSTATE_PARTS.len());
        assert_eq!(out["fissures"], Value::Null);
        assert_eq!(out["descendia"], Value::Bool(true));
    }

    /// A read the service refuses: counted, whole and part by part. "Too many requests" (429)
    /// ends the read at once; any other refusal (a 5xx) asks for the parts as before, but stops
    /// after three refused in a row. Every part is still there, `null` where it wasn't given, so
    /// the game's own file fills what it can as before.
    #[test]
    fn a_refused_worldstate_read_asks_little_more() {
        let refusing = |err: fn() -> Unavailable| {
            let mut asked = Vec::new();
            let out = read_world(|p| { asked.push(p.to_string()); Err(err()) });
            assert_eq!(out.len(), WORLDSTATE_PARTS.len(), "every part, null where it wasn't given");
            assert!(out.values().all(Value::is_null));
            asked
        };
        assert_eq!(refusing(|| Unavailable::Limited), [""], "429: the whole worldstate asked once, and nothing more");
        assert_eq!(refusing(|| Unavailable::Refused), ["", "fissures", "vaultTrader", "voidTrader"], "an error: three parts, then no more");
        assert_eq!(refusing(|| Unavailable::Unreachable), [""], "unreachable: as before");

        // A part answering 429 part way ends the read there.
        let mut asked = 0;
        let out = read_world(|p| { asked += 1; match p { "" => Err(Unavailable::Refused), "fissures" | "vaultTrader" => Ok(Value::Bool(true)), _ => Err(Unavailable::Limited) } });
        assert_eq!(asked, 4, "the whole, two parts given, then the 429");
        assert_eq!((out["fissures"].clone(), out["voidTrader"].clone(), out.len()), (Value::Bool(true), Value::Null, WORLDSTATE_PARTS.len()));

        // Refusals that are not in a row don't stop the read: a part given starts the count again.
        let mut asked = 0;
        let out = read_world(|p| { asked += 1; if p.is_empty() || ["vaultTrader", "voidTrader", "nightwave", "sortie"].contains(&p) { Err(Unavailable::Refused) } else { Ok(Value::Bool(true)) } });
        assert_eq!(asked, 1 + WORLDSTATE_PARTS.len(), "two refused, one given, two refused: every part asked");
        assert_eq!(out["descendia"], Value::Bool(true));

        // A whole answer is one request, as before.
        let mut asked = 0;
        let out = read_world(|_| { asked += 1; Ok(serde_json::json!({ "fissures": [] })) });
        assert_eq!((asked, out["fissures"].is_array(), out["sortie"].is_null()), (1, true, true));
    }

    /// What the HTTP library gives for a 429 and a 5xx, from a server on this machine.
    #[test]
    fn a_429_is_told_from_other_refusals() {
        let (addr, served) = test_http::serve_status("429 Too Many Requests", "{}");
        assert!(matches!(get_json_at(&addr), Err(Unavailable::Limited)));
        served.join().unwrap();
        let (addr, served) = test_http::serve_status("503 Service Unavailable", "{}");
        assert!(matches!(get_json_at(&addr), Err(Unavailable::Refused)));
        served.join().unwrap();
    }

    /// The game's log looked for in Steam's libraries: a find is kept for 60 s, and a miss too,
    /// so with no log the 2-second poll doesn't search on every tick. Counted with the finder.
    #[test]
    fn a_log_not_found_is_remembered_as_a_find_is() {
        let t0 = Instant::now();
        let mut found = None;
        let mut searches = 0;
        let mut look = |found: &mut Option<(Option<PathBuf>, Instant)>, secs: u64| kept_or_found(found, t0 + Duration::from_secs(secs), || { searches += 1; None });
        // A minute of polls every 2 s with no log anywhere: one search.
        for s in (0..60).step_by(2) {
            assert_eq!(look(&mut found, s), None);
        }
        // 60 s on, it is looked for again.
        assert_eq!(look(&mut found, 60), None);
        drop(look);
        assert_eq!(searches, 2, "a search a minute, as for a log found");

        // A log found is kept while it is there; gone, it is looked for at once.
        let dir = std::env::temp_dir().join(format!("myorbiter-ee-kept-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let log = dir.join("EE.log");
        fs::write(&log, "").unwrap();
        let mut searches = 0;
        let mut found = None;
        for s in [0, 2, 4] {
            assert_eq!(kept_or_found(&mut found, t0 + Duration::from_secs(s), || { searches += 1; Some(log.clone()) }), Some(log.clone()));
        }
        assert_eq!(searches, 1);
        fs::remove_file(&log).unwrap();
        assert_eq!(kept_or_found(&mut found, t0 + Duration::from_secs(6), || { searches += 1; None }), None);
        assert_eq!(searches, 2, "the log gone: looked for again at once");
        fs::remove_dir_all(&dir).unwrap();

        // A path set in Settings is taken at once, whatever the last search found: no search.
        let mut searches = 0;
        let set = dir.join("Warframe").join("EE.log").to_string_lossy().into_owned();
        assert_eq!(log_to_follow(Some(set.clone()), || { searches += 1; None }).map(|p| p.is_some()), Ok(true));
        assert_eq!(searches, 0);
        assert_eq!(log_to_follow(None, || { searches += 1; None }), Ok(None));
        assert_eq!(searches, 1, "none set: searched");
    }

    #[test]
    fn reads_the_window_mode_from_ee_cfg() {
        assert_eq!(window_mode("Graphics.DisplayAspectRatio=DAR_WIDESCREEN_16x9\r\nGraphics.WindowMode=MODE_BORDERLESS\r\n").as_deref(), Some("MODE_BORDERLESS"));
        assert_eq!(window_mode("Graphics.WindowMode=MODE_FULLSCREEN").as_deref(), Some("MODE_FULLSCREEN"));
        assert_eq!(window_mode("Graphics.WindowMode=<script>"), None);
        assert_eq!(window_mode("nothing here"), None);
    }

    /// An EE.cfg that is a named pipe beside a log in a Steam library someone else can write: no
    /// mode, at once, rather than the command waiting on the pipe for good.
    #[cfg(unix)]
    #[test]
    fn an_ee_cfg_that_is_not_a_plain_file_is_passed_over_at_once() {
        let dir = std::env::temp_dir().join(format!("myorbiter-eecfg-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let log = dir.join("EE.log");
        fs::write(dir.join("EE.cfg"), "Graphics.WindowMode=MODE_BORDERLESS\n").unwrap();
        assert_eq!(window_mode_beside(&log).as_deref(), Some("MODE_BORDERLESS"));
        fs::remove_file(dir.join("EE.cfg")).unwrap();
        assert!(std::process::Command::new("mkfifo").arg(dir.join("EE.cfg")).status().unwrap().success());
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let _ = tx.send(window_mode_beside(&log));
        });
        assert_eq!(rx.recv_timeout(Duration::from_secs(5)), Ok(None), "no mode, and at once");
        // Larger than any real one (sparse): not read.
        fs::remove_file(dir.join("EE.cfg")).unwrap();
        let f = fs::File::create(dir.join("EE.cfg")).unwrap();
        f.set_len(EE_CFG_MAX + 1).unwrap();
        drop(f);
        std::io::Write::write_all(&mut fs::OpenOptions::new().append(true).open(dir.join("EE.cfg")).unwrap(), b"\nGraphics.WindowMode=MODE_WINDOWED\n").unwrap();
        assert_eq!(window_mode_beside(&dir.join("EE.log")), None);
        fs::remove_dir_all(&dir).ok();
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

#[cfg(all(test, windows))]
mod local_path_tests {
    use super::{checked_path, local_path};
    use std::path::Path;

    #[test]
    fn network_paths_are_refused() {
        assert!(local_path(Path::new(r"C:\Users\x\AppData")));
        assert!(local_path(Path::new(r"\\?\C:\Users\x")));
        for p in [r"\\host\share\x", r"\\?\UNC\host\share\x", r"\\.\pipe\x"] {
            assert!(!local_path(Path::new(p)), "{p}");
            assert!(checked_path(p).is_err(), "{p}");
        }
    }
}
