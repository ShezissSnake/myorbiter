//! Builds from Nox's Frame (noxsframe.com), a fan-made build planner by Senjunox.
//!
//! It has no API. Its terms (Nov 2026) forbid only automated mass requests, and its robots.txt
//! allows the public pages MyOrbiter reads (it disallows /api/, /builder, /account, /login and the
//! admin pages, which MyOrbiter never touches). So MyOrbiter reads two kinds of public page, on demand
//! and as gently as a person would:
//!
//! - `/builds?item=<unique name>`: an item's builds, top-voted first (the site's default order);
//! - `/builds/<id>-<slug>`: one build. Its loadout is the page's "build code" (`NFB1:` and
//!   base64url of zlib-packed JSON keyed by the game's unique names), with schema.org data for
//!   the title, author and dates, and the vote counter.
//!
//! Only GET, with an honest User-Agent, at most one request every three seconds across MyOrbiter,
//! with timeouts. Each answer is cached for seven days in `<cache>/noxsframe/`; "refresh" asks
//! again under the same spacing. A "slow down", a refusal or a browser check stops all reads for
//! a while: MyOrbiter never works around a protection. Mapping to MyOrbiter's builds is the page's
//! business (src/lib/core/builds/noxsframe.ts).

use serde_json::{json, Value};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const SITE: &str = "https://noxsframe.com";
/// How MyOrbiter introduces itself to Nox's Frame (in place of `crate::user_agent()`).
fn user_agent() -> String {
    format!("MyOrbiter/{} (Warframe companion; build lookup; contact via noxsframe Discord)", crate::version())
}
/// At most one request this often, across MyOrbiter.
pub const GAP: Duration = Duration::from_secs(3);
/// How long an answer is kept before it's asked for again.
pub const KEEP_MS: u64 = 7 * 86_400_000;
/// After a "slow down", a refusal or a browser check: no reads for this long.
const COOL_OFF: Duration = Duration::from_secs(15 * 60);
/// Pages are about 0.3 to 0.9 MB; anything far larger isn't one of them.
const MAX_PAGE: u64 = 4 * 1024 * 1024;
/// A decoded build code is a few kB of JSON.
const MAX_CODE_JSON: u64 = 512 * 1024;
/// Builds read from one item's list (its first page, top-voted first).
const MAX_LISTED: usize = 10;
/// A crafted page mustn't keep a processor core busy: each of these is far past what the site's
/// own pages hold, and what a page has beyond it isn't looked at. Streamed parts looked up for one
/// card (a real one names three, its points and date in the last), and how much of each is read.
const MAX_PARTS: usize = 12;
const MAX_PART: usize = 20_000;
/// Build codes given as a text row that are looked up on a page (a real one gives one).
const MAX_CODE_ROWS: usize = 12;
/// Objects read in search of the vote counter (a real page's is among the first).
const MAX_COUNTERS: usize = 200;
/// How much of each such object is read, in bytes (the counter is a few numbers).
const MAX_COUNTER: usize = 20_000;
/// Game modes of one build (the site has fewer), and how long a mode's name may be, in bytes.
const MAX_MODES: usize = 40;
const MAX_MODE_NAME: usize = 200;

// ------------------------------------------------------------------ spacing

/// Keeps requests at least `gap` apart, start to start. Callers queue on the lock, so two pages
/// asking at once still go out one after the other.
pub struct Spacer {
    last: Mutex<Option<Instant>>,
    gap: Duration,
}

impl Spacer {
    pub const fn new(gap: Duration) -> Self {
        Spacer { last: Mutex::new(None), gap }
    }

    /// Waits for this request's turn, then marks it as taken.
    pub fn turn(&self) {
        let mut last = self.last.lock().unwrap_or_else(|e| e.into_inner());
        let wait = wait_needed(*last, Instant::now(), self.gap);
        if !wait.is_zero() {
            std::thread::sleep(wait);
        }
        *last = Some(Instant::now());
    }
}

/// How long to wait before the next request, the last one having gone out at `last`.
pub fn wait_needed(last: Option<Instant>, now: Instant, gap: Duration) -> Duration {
    last.map_or(Duration::ZERO, |at| gap.saturating_sub(now.saturating_duration_since(at)))
}

static SPACER: Spacer = Spacer::new(GAP);
static COOL_UNTIL: Mutex<Option<Instant>> = Mutex::new(None);

fn cooling() -> Option<Duration> {
    let until = (*COOL_UNTIL.lock().unwrap_or_else(|e| e.into_inner()))?;
    until.checked_duration_since(Instant::now()).filter(|d| !d.is_zero())
}

fn cool_off() {
    *COOL_UNTIL.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now() + COOL_OFF);
}

/// A reply that says "not like this": too many requests, a refusal, the site busy, or a browser
/// check (Cloudflare's "Just a moment", a captcha). MyOrbiter stops asking for a while.
pub fn is_turned_away(status: u16, body: &str) -> bool {
    if matches!(status, 401 | 403 | 429 | 503) {
        return true;
    }
    let mut cut = body.len().min(20_000);
    while !body.is_char_boundary(cut) {
        cut -= 1;
    }
    let head = &body[..cut];
    let lower = head.to_ascii_lowercase();
    lower.contains("just a moment...") || lower.contains("cf-chl") || lower.contains("captcha") || lower.contains("challenge-platform")
}

// ------------------------------------------------------------------ fetching

/// One public page, as text. GET only, spaced, with a timeout and a size cap.
fn get_page(url: &str) -> Result<String, String> {
    let waiting = |left: Duration| format!("Nox's Frame asked MyOrbiter to wait; trying again in {} min", left.as_secs() / 60 + 1);
    if let Some(left) = cooling() {
        return Err(waiting(left));
    }
    SPACER.turn();
    // Again after the turn: the request before this one may have been turned away meanwhile.
    if let Some(left) = cooling() {
        return Err(waiting(left));
    }
    let resp = crate::request("GET", url)
        .set("User-Agent", &user_agent())
        .set("Accept", "text/html")
        .set("Accept-Language", "en")
        .timeout(Duration::from_secs(20))
        .call();
    let path = url.strip_prefix(SITE).unwrap_or(url);
    match resp {
        Ok(r) => {
            let mut body = String::new();
            r.into_reader().take(MAX_PAGE).read_to_string(&mut body).map_err(|e| format!("Nox's Frame's page didn't arrive whole ({e})"))?;
            if is_turned_away(200, &body) {
                cool_off();
                log::warn!(target: "myorbiter::noxsframe", "GET {path}: a browser check; not reading for a while");
                return Err("Nox's Frame showed a browser check; MyOrbiter doesn't get past those, so it stops asking for a while".into());
            }
            Ok(body)
        }
        Err(ureq::Error::Status(code, r)) => {
            let body = r.into_string().unwrap_or_default();
            log::warn!(target: "myorbiter::noxsframe", "GET {path}: {code}");
            if is_turned_away(code, &body) {
                cool_off();
                return Err(format!("Nox's Frame turned the request away ({code}); MyOrbiter stops asking for a while"));
            }
            Err(format!("Nox's Frame answered {code}"))
        }
        Err(e) => {
            log::warn!(target: "myorbiter::noxsframe", "GET {path}: {e}");
            Err(format!("Couldn't reach Nox's Frame ({e})"))
        }
    }
}

/// A game unique name, as MyOrbiter will put it in a URL: `/Lotus/…`, letters, digits, `_` and `/`.
pub fn plain_unique_name(s: &str) -> bool {
    s.starts_with("/Lotus/") && s.len() < 200 && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'_' | b'-'))
}

/// A build's path segment (`<id>-<slug>`): letters, digits, `_` and `-` only.
pub fn plain_segment(s: &str) -> bool {
    !s.is_empty() && s.len() <= 160 && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

pub fn list_url(item: &str) -> String {
    format!("{SITE}/builds?item={}", item.replace('/', "%2F"))
}

pub fn build_url(segment: &str) -> String {
    format!("{SITE}/builds/{segment}")
}

// ------------------------------------------------------------------ reading pages

/// The Next.js data a page carries (`self.__next_f.push([1,"…"])` chunks), joined.
pub fn flight(html: &str) -> String {
    let mut out = String::new();
    let mut rest = html;
    while let Some(i) = rest.find("self.__next_f.push(") {
        rest = &rest[i + "self.__next_f.push(".len()..];
        let mut stream = serde_json::Deserializer::from_str(rest).into_iter::<Value>();
        if let Some(Ok(Value::Array(a))) = stream.next() {
            if let (Some(1), Some(Value::String(s))) = (a.first().and_then(Value::as_u64), a.get(1)) {
                out.push_str(s);
            }
        }
    }
    out
}

/// `&#x27;`, `&amp;` and the like, for text taken out of the page's HTML.
fn unescape_html(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        let end = rest.bytes().take(11).position(|b| b == b';');
        let decoded = end.and_then(|e| match &rest[1..e] {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            "nbsp" => Some(' '),
            n if n.starts_with("#x") || n.starts_with("#X") => u32::from_str_radix(&n[2..], 16).ok().and_then(char::from_u32),
            n if n.starts_with('#') => n[1..].parse().ok().and_then(char::from_u32),
            _ => None,
        });
        match (decoded, end) {
            (Some(c), Some(e)) => {
                out.push(c);
                rest = &rest[e + 1..];
            }
            _ => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// The start of `s`, `max` bytes at most: stepped back to a character boundary, since slicing
/// inside one panics (and panics abort).
fn head(s: &str, max: usize) -> &str {
    let mut end = s.len().min(max);
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    &s[..end]
}

/// The text of some HTML: tags and comments dropped, entities decoded, spaces collapsed.
fn text_of(html: &str) -> String {
    let mut out = String::new();
    let mut rest = html;
    loop {
        match rest.find('<') {
            Some(i) => {
                out.push_str(&rest[..i]);
                rest = &rest[i..];
                let end = if rest.starts_with("<!--") { rest.find("-->").map(|e| e + 3) } else { rest.find('>').map(|e| e + 1) };
                match end {
                    Some(e) => rest = &rest[e..],
                    None => break,
                }
            }
            None => {
                out.push_str(rest);
                break;
            }
        }
    }
    unescape_html(&out).split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The inside of the first element in `html` that starts with `open` and ends at `close`.
fn inner<'a>(html: &'a str, open: &str, close: &str) -> Option<&'a str> {
    let i = html.find(open)?;
    let start = i + html[i..].find('>')? + 1;
    let end = start + html[start..].find(close)?;
    Some(&html[start..end])
}

/// "11/1/2026" (the site's English dates) as "2026-11-01".
pub fn us_date(s: &str) -> Option<String> {
    let mut it = s.split('/');
    let (m, d, y): (u32, u32, u32) = (it.next()?.parse().ok()?, it.next()?.parse().ok()?, it.next()?.parse().ok()?);
    (it.next().is_none() && (1..=12).contains(&m) && (1..=31).contains(&d) && (2000..3000).contains(&y)).then(|| format!("{y:04}-{m:02}-{d:02}"))
}

/// The points shown on a card (`title="12 points"`), and its date ("· 11/1/2026").
fn points_and_date(html: &str) -> (Option<i64>, Option<String>) {
    let mut points = None;
    if let Some(i) = html.find(" point\"").or_else(|| html.find(" points\"")) {
        let before = &html[..i];
        let start = before.rfind('"').map_or(0, |q| q + 1);
        points = before[start..].trim().parse().ok();
    }
    let text = text_of(html);
    let date = text.split('·').skip(1).filter_map(|p| p.split_whitespace().next()).find_map(us_date);
    (points, date)
}

/// An item's builds from its list page, top-voted first, as the site orders them.
pub fn read_list(html: &str) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    let mut rest = html;
    while let Some(i) = rest.find("href=\"/builds/") {
        rest = &rest[i + "href=\"/builds/".len()..];
        let Some(q) = rest.find('"') else { break };
        let segment = &rest[..q];
        let Some(end) = rest.find("</a>") else { break };
        let card = &rest[..end];
        rest = &rest[end..];
        if !plain_segment(segment) || !card.contains("<h3") || out.iter().any(|v| v["path"] == segment) {
            continue;
        }
        let title = inner(card, "<h3", "</h3>").map(text_of).unwrap_or_default();
        let meta = inner(card, "<p class=\"truncate", "</p>").map(text_of).unwrap_or_default();
        let (item_name, by) = meta.split_once('·').map_or(("", meta.as_str()), |(a, b)| (a.trim(), b.trim()));
        let author = by.strip_prefix("by ").unwrap_or(by).trim();
        let tags: Vec<String> = inner(card, "<p class=\"flex flex-wrap", "</p>")
            .map(|p| p.split("</span>").map(text_of).filter(|t| !t.is_empty()).collect())
            .unwrap_or_default();
        // Points and date are in the card, or streamed in after it (a <template id="P:n"> whose
        // content arrives as <div hidden id="S:n">).
        let (mut points, mut date) = points_and_date(card);
        for t in card.split("<template id=\"P:").skip(1).take(MAX_PARTS) {
            if points.is_some() && date.is_some() {
                break;
            }
            let id: String = t.chars().take_while(|c| c.is_ascii_hexdigit()).collect();
            let open = format!("<div hidden id=\"S:{id}\">");
            if let Some(k) = html.find(&open) {
                // Up to the part's end, MAX_PART bytes at most.
                let body = head(&html[k..], MAX_PART);
                let (p, d) = points_and_date(body.split("</div><script").next().unwrap_or(body));
                points = points.or(p);
                date = date.or(d);
            }
        }
        out.push(json!({
            "path": segment, "url": build_url(segment), "title": title, "item": item_name,
            "author": author, "votes": points, "date": date, "tags": tags,
        }));
        if out.len() >= MAX_LISTED {
            break;
        }
    }
    out
}

/// What an item's list page has to show for MyOrbiter to read it: at least one build card (what
/// `read_list` looks for: a `href="/builds/<id>-<slug>"` link holding an `<h3>` title), or, with
/// none, the page's own data (the Next.js flight `flight` reads) naming the item asked for, as
/// the site's list pages carry the address they answer. A page with neither (a consent or error
/// page served as 200, another page of the site) can't be told from "nobody has posted one", so
/// it is an error, and not kept. Not caught: the item's own list page with card markup changed
/// past what `read_list` knows still names the item, so it reads as none (it never replaces a
/// kept list with builds, though: see `cached_or_fetch`).
pub const UNREADABLE_LIST: &str = "the page didn't look like a list of builds; Nox's Frame may have changed it";

/// Why a kept list with builds is shown when the page now reads as none (see `cached_or_fetch`).
pub const EMPTIED_LIST: &str = "the page listed no builds when last read";

/// An item's builds from its list page (`read_list`), or an error when the page isn't one
/// MyOrbiter can read (see `UNREADABLE_LIST`).
pub fn read_item_list(html: &str, item: &str) -> Result<Vec<Value>, String> {
    let list = read_list(html);
    if !list.is_empty() {
        return Ok(list);
    }
    let data = flight(html);
    let named = !data.is_empty() && [item.to_string(), item.replace('/', "%2F"), item.replace('/', "%2f")].iter().any(|n| data.contains(n.as_str()));
    if named {
        Ok(list)
    } else {
        Err(UNREADABLE_LIST.into())
    }
}

/// The build code on a build page: a `code` prop, given inline or as a text row (`$a5` pointing
/// at `a5:T<hex length>,NFB1:…`).
pub fn code_in(flight: &str) -> Option<String> {
    let ok = |c: &str| c.starts_with("NFB") && c.len() > 8 && c.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b':'));
    let mut rest = flight;
    let mut rows = 0;
    while let Some(i) = rest.find("\"code\":\"") {
        rest = &rest[i + "\"code\":\"".len()..];
        let Some(q) = rest.find('"') else { break };
        let v = &rest[..q];
        if ok(v) {
            return Some(v.to_string());
        }
        if let Some(row) = v.strip_prefix('$').filter(|r| !r.is_empty() && r.bytes().all(|b| b.is_ascii_hexdigit())) {
            if let Some(code) = text_row(flight, row, ok) {
                return Some(code.to_string());
            }
            rows += 1;
            if rows >= MAX_CODE_ROWS {
                break;
            }
        }
    }
    None
}

/// A flight text row's content (`<row>:T<hex byte length>,<text>`; the next row follows with no
/// separator), the first such row whose text passes `ok`.
fn text_row<'a>(flight: &'a str, row: &str, ok: impl Fn(&str) -> bool) -> Option<&'a str> {
    let marker = format!("{row}:T");
    let mut from = 0;
    while let Some(i) = flight[from..].find(&marker).map(|i| i + from) {
        from = i + 1;
        let after = &flight[i + marker.len()..];
        let Some(comma) = after.bytes().take(9).position(|b| b == b',').filter(|&c| c > 0) else { continue };
        let Ok(len) = usize::from_str_radix(&after[..comma], 16) else { continue };
        if let Some(text) = after.get(comma + 1..comma + 1 + len).filter(|t| ok(t)) {
            return Some(text);
        }
    }
    None
}

/// A build code's JSON. Only `NFB1:` (zlib, base64url) is known.
pub fn decode_code(code: &str) -> Result<Value, String> {
    use base64::Engine;
    let code = code.trim();
    let Some(body) = code.strip_prefix("NFB1:") else {
        return Err(if code.starts_with("NFB") { "a newer Nox's Frame build code than MyOrbiter can read".into() } else { "not a Nox's Frame build code".into() });
    };
    let packed = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(body.trim_end_matches('=')).map_err(|_| "the build code is cut short or changed".to_string())?;
    let mut raw = Vec::new();
    flate2::read::ZlibDecoder::new(&packed[..]).take(MAX_CODE_JSON).read_to_end(&mut raw).map_err(|_| "the build code is cut short or changed".to_string())?;
    let v: Value = serde_json::from_slice(&raw).map_err(|_| "the build code doesn't hold a build".to_string())?;
    if !v.is_object() {
        return Err("the build code doesn't hold a build".into());
    }
    Ok(v)
}

/// The game modes a build page tags it with (`<a title="Game mode" href="/builds?mode=steelpath">
/// Steel Path</a>`): their keys and their labels, in the page's order.
pub fn game_modes(html: &str) -> (Vec<String>, Vec<String>) {
    let (mut keys, mut labels) = (Vec::new(), Vec::new());
    let mut rest = html;
    while let Some(i) = rest.find("href=\"/builds?mode=") {
        let tag_start = rest[..i].rfind('<').unwrap_or(0);
        let after = &rest[i + "href=\"/builds?mode=".len()..];
        let key: String = after.chars().take_while(|c| c.is_ascii_lowercase()).collect();
        let tag_end = after.find('>').map_or(after.len(), |e| e + 1);
        let tag = &rest[tag_start..i + "href=\"/builds?mode=".len() + tag_end];
        rest = &after[tag_end..];
        if !tag.contains("title=\"Game mode\"") || key.is_empty() || keys.contains(&key) {
            continue;
        }
        // A name that doesn't end within its limit isn't one.
        let label = head(rest, MAX_MODE_NAME).split_once('<').map(|(name, _)| unescape_html(name).trim().to_string()).unwrap_or_default();
        if !label.is_empty() {
            keys.push(key);
            labels.push(label);
            if keys.len() >= MAX_MODES {
                break;
            }
        }
    }
    (keys, labels)
}

/// One build from its page: title, description, author and dates (schema.org data), the vote
/// counter, its game modes, and the decoded build code.
pub fn read_build(html: &str, segment: &str) -> Result<Value, String> {
    let mut meta = Value::Null;
    let mut rest = html;
    while let Some(i) = rest.find("<script type=\"application/ld+json\"") {
        rest = &rest[i..];
        let Some(start) = rest.find('>') else { break };
        let Some(end) = rest.find("</script>") else { break };
        // A tag whose first '>' is the one closing </script> has nothing between: get(), not a
        // slice that would panic.
        if let Some(Ok(v)) = rest.get(start + 1..end).map(serde_json::from_str::<Value>) {
            if v["@type"] == "CreativeWork" {
                meta = v;
                break;
            }
        }
        rest = &rest[end..];
    }
    let f = flight(html);
    let code = code_in(&f).ok_or("MyOrbiter couldn't find the build on its page (the page may have changed)")?;
    let decoded = decode_code(&code)?;
    // The vote counter: {"id":"…","score":n,"up":n,"down":n,…}.
    let mut votes = Value::Null;
    let mut r = f.as_str();
    let mut tried = 0;
    while let Some(i) = r.find(",\"score\":").filter(|_| tried < MAX_COUNTERS) {
        let open = r[..i].rfind('{');
        if let Some(o) = open.filter(|o| i - o < 80) {
            tried += 1;
            if let Some(Ok(v)) = serde_json::Deserializer::from_str(head(&r[o..], MAX_COUNTER)).into_iter::<Value>().next() {
                if v["id"].is_string() && v["score"].is_i64() {
                    votes = v;
                    break;
                }
            }
        }
        r = &r[i + 1..];
    }
    let (modes, tags) = game_modes(html);
    let id = votes["id"].as_str().map(str::to_string).unwrap_or_else(|| segment.chars().take(12).collect());
    let s = |v: &Value| v.as_str().map(|t| t.chars().take(4000).collect::<String>());
    Ok(json!({
        "id": id,
        "path": segment,
        // Always the page that was read, never the address the page names for itself: a link
        // MyOrbiter opens is a build page on noxsframe.com and nothing else.
        "url": build_url(segment),
        "title": s(&meta["name"]).or_else(|| s(&decoded["name"])),
        "description": s(&meta["description"]),
        "author": s(&meta["author"]["name"]),
        "item": s(&meta["about"]["name"]),
        "published": s(&meta["datePublished"]),
        "modified": s(&meta["dateModified"]),
        "votes": votes.get("score").cloned().unwrap_or(Value::Null),
        "up": votes.get("up").cloned().unwrap_or(Value::Null),
        "down": votes.get("down").cloned().unwrap_or(Value::Null),
        "modes": modes,
        "tags": tags,
        "code": code,
        "build": decoded,
    }))
}

// ------------------------------------------------------------------ cache

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// Whether an answer fetched at `at` still counts at `now` (and isn't from the future).
pub fn fresh(at: u64, now: u64) -> bool {
    at <= now + 86_400_000 && now.saturating_sub(at) < KEEP_MS
}

fn cache_file(dir: &Path, kind: &str, key: &str) -> PathBuf {
    let key: String = key.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect();
    dir.join(format!("{kind}-{key}.json"))
}

#[cfg(test)]
fn read_cache(path: &Path) -> Option<(u64, Value)> {
    read_entry(path).map(|(at, _, data)| (at, data))
}

/// A kept answer: `fetchedAt`, the time the week's wait runs from; `readAt`, only on a kept list
/// the page last read as none over (see `cached_or_fetch`), when its builds were really read (a
/// value that isn't a time, or is later than `fetchedAt`, counts as none); and the data. A file
/// without `readAt` (every file written before it, and every other answer) reads as before, and
/// a build that doesn't know `readAt` reads a kept copy as checked at `fetchedAt`, as it wrote it.
fn read_entry(path: &Path) -> Option<(u64, Option<u64>, Value)> {
    let v: Value = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
    let at = v["fetchedAt"].as_u64()?;
    Some((at, v["readAt"].as_u64().filter(|r| *r <= at), v.get("data")?.clone()))
}

fn write_cache(path: &Path, at: u64, data: &Value) {
    write_entry(path, at, None, data);
}

fn write_entry(path: &Path, at: u64, read_at: Option<u64>, data: &Value) {
    let entry = match read_at {
        Some(r) => json!({ "fetchedAt": at, "readAt": r, "data": data }),
        None => json!({ "fetchedAt": at, "data": data }),
    };
    let bytes = serde_json::to_vec(&entry).unwrap_or_default();
    if let Err(e) = crate::write_atomic(path, &bytes, false) {
        log::warn!(target: "myorbiter::noxsframe", "keeping {}: {e}", path.display());
    }
}

/// An answer from the cache when it's fresh (or `refresh` is off and the network fails), else
/// from the network. `{fetchedAt, fromCache, stale, error?, data}`; `cached_only`: null when
/// nothing is kept, and never the network.
pub fn cached_or_fetch(path: &Path, refresh: bool, cached_only: bool, fetch: impl FnOnce() -> Result<Value, String>) -> Result<Value, String> {
    let kept = read_entry(path);
    let now = now_ms();
    if let Some((at, read_at, data)) = &kept {
        if cached_only || (!refresh && fresh(*at, now)) {
            // A kept copy within its week: said to be one on every open, with the day its builds
            // were read and the reason, as on the open that checked.
            if let Some(read_at) = read_at {
                return Ok(json!({ "fetchedAt": read_at, "fromCache": true, "stale": true, "error": EMPTIED_LIST, "data": data }));
            }
            return Ok(json!({ "fetchedAt": at, "fromCache": true, "stale": !fresh(*at, now), "data": data }));
        }
    }
    if cached_only {
        return Ok(Value::Null);
    }
    let fetched = fetch();
    // A list page that reads as no builds where a list with builds is kept is more likely a page
    // MyOrbiter no longer reads right than every build gone: the kept list stays, shown as old with
    // the reason, and is kept as checked now (`fetchedAt`), so the page is asked for again in a
    // week (or on a refresh), as an empty list would have been; `readAt` keeps the time its builds
    // were read, through every check after. An empty list over an empty one, or over nothing, is
    // kept as before.
    if let (Ok(data), Some((at, read_at, kept_data))) = (&fetched, &kept) {
        if data.as_array().is_some_and(Vec::is_empty) && kept_data.as_array().is_some_and(|a| !a.is_empty()) {
            let read_at = read_at.unwrap_or(*at);
            write_entry(path, now, Some(read_at), kept_data);
            return Ok(json!({ "fetchedAt": read_at, "fromCache": true, "stale": true, "error": EMPTIED_LIST, "data": kept_data }));
        }
    }
    match fetched {
        Ok(data) => {
            write_cache(path, now, &data);
            Ok(json!({ "fetchedAt": now, "fromCache": false, "stale": false, "data": data }))
        }
        // Offline or turned away: what was kept is better than nothing, said to be old (a kept
        // copy by the day its builds were read). The file stays as it was.
        Err(e) => match kept {
            Some((at, read_at, data)) => Ok(json!({ "fetchedAt": read_at.unwrap_or(at), "fromCache": true, "stale": true, "error": e, "data": data })),
            None => Err(e),
        },
    }
}

/// An item's top builds on Nox's Frame (see `read_list`).
pub fn item_builds(cache_dir: &Path, item: &str, refresh: bool) -> Result<Value, String> {
    if !plain_unique_name(item) {
        return Err("not an item MyOrbiter looks up".into());
    }
    let path = cache_file(&cache_dir.join("noxsframe"), "list", item);
    cached_or_fetch(&path, refresh, false, || {
        let html = get_page(&list_url(item))?;
        read_item_list(&html, item).map(Value::Array).inspect_err(|e| log::warn!(target: "myorbiter::noxsframe", "the list for {item}: {e}"))
    })
}

/// One build (see `read_build`).
pub fn build(cache_dir: &Path, segment: &str, refresh: bool, cached_only: bool) -> Result<Value, String> {
    if !plain_segment(segment) {
        return Err("not a Nox's Frame build".into());
    }
    let path = cache_file(&cache_dir.join("noxsframe"), "build", segment);
    cached_or_fetch(&path, refresh, cached_only, || get_page(&build_url(segment)).and_then(|html| read_build(&html, segment)))
}

#[cfg(test)]
mod tests {
    use super::*;

    const LIST: &str = include_str!("../../tests/fixtures/noxsframe/list.html");
    const MIRAGE: &str = include_str!("../../tests/fixtures/noxsframe/build-mirage.html");
    const NUKOR: &str = include_str!("../../tests/fixtures/noxsframe/build-nukor.html");

    #[test]
    fn requests_are_spaced() {
        let t0 = Instant::now();
        let gap = Duration::from_secs(3);
        assert_eq!(wait_needed(None, t0, gap), Duration::ZERO, "the first goes at once");
        assert_eq!(wait_needed(Some(t0), t0 + Duration::from_secs(1), gap), Duration::from_secs(2));
        assert_eq!(wait_needed(Some(t0), t0 + Duration::from_secs(5), gap), Duration::ZERO);
        // Three turns, from two threads at once: each starts at least a gap after the one before.
        let spacer = std::sync::Arc::new(Spacer::new(Duration::from_millis(60)));
        let times = std::sync::Arc::new(Mutex::new(Vec::new()));
        let handles: Vec<_> = (0..3)
            .map(|_| {
                let (s, t) = (spacer.clone(), times.clone());
                std::thread::spawn(move || {
                    s.turn();
                    t.lock().unwrap().push(Instant::now());
                })
            })
            .collect();
        handles.into_iter().for_each(|h| h.join().unwrap());
        let mut t = times.lock().unwrap().clone();
        t.sort();
        for w in t.windows(2) {
            assert!(w[1] - w[0] >= Duration::from_millis(55), "{:?}", w[1] - w[0]);
        }
    }

    /// A request already waiting its turn when Nox's Frame answers 429 doesn't go out after it.
    /// Against a listener on 127.0.0.1 that answers every request with a 429, half a second late.
    /// The only test that calls `get_page` (the cool-off it sets is process-wide, and cleared here).
    #[test]
    fn a_request_waiting_its_turn_does_not_go_after_a_429() {
        use std::io::Write;
        use std::sync::Arc;
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        l.set_nonblocking(true).unwrap();
        let port = l.local_addr().unwrap().port();
        let seen = Arc::new(Mutex::new(Vec::<String>::new()));
        let got = seen.clone();
        std::thread::spawn(move || {
            let end = Instant::now() + Duration::from_secs(8);
            while Instant::now() < end {
                match l.accept() {
                    Ok((mut s, _)) => {
                        s.set_nonblocking(false).unwrap();
                        let mut buf = [0u8; 2048];
                        let n = s.read(&mut buf).unwrap_or(0);
                        got.lock().unwrap().push(String::from_utf8_lossy(&buf[..n]).lines().next().unwrap_or("").to_string());
                        std::thread::sleep(Duration::from_millis(500));
                        let _ = s.write_all(b"HTTP/1.1 429 Too Many Requests\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                    }
                    Err(_) => std::thread::sleep(Duration::from_millis(20)),
                }
            }
        });
        let a_url = format!("http://127.0.0.1:{port}/a");
        let b_url = format!("http://127.0.0.1:{port}/b");
        let a = std::thread::spawn(move || get_page(&a_url));
        // B asks while A is out, before its answer: it passes the first check and waits its turn.
        std::thread::sleep(Duration::from_millis(200));
        let b = std::thread::spawn(move || get_page(&b_url));
        let (ra, rb) = (a.join().unwrap(), b.join().unwrap());
        *COOL_UNTIL.lock().unwrap() = None;
        let s = seen.lock().unwrap().clone();
        assert_eq!(s.len(), 1, "requests: {s:?}; A: {ra:?}; B: {rb:?}");
        assert!(rb.is_err_and(|e| e.contains("asked MyOrbiter to wait")));
    }

    #[test]
    fn a_refusal_or_a_browser_check_stops_reads() {
        assert!(is_turned_away(429, ""));
        assert!(is_turned_away(403, ""));
        assert!(is_turned_away(200, "<title>Just a moment...</title>"));
        assert!(is_turned_away(200, "<script src=\"/cdn-cgi/challenge-platform/h/b\"></script>"));
        assert!(!is_turned_away(200, MIRAGE));
        assert!(!is_turned_away(404, "Not found"));
    }

    #[test]
    fn only_plain_names_go_into_urls() {
        assert_eq!(list_url("/Lotus/Powersuits/Harlequin/MiragePrime"), "https://noxsframe.com/builds?item=%2FLotus%2FPowersuits%2FHarlequin%2FMiragePrime");
        assert!(plain_unique_name("/Lotus/Weapons/Tenno/Melee/Glaives/PrimeGlaive/PrimeGlaiveWeapon"));
        assert!(!plain_unique_name("/Lotus/x&page=2"));
        assert!(!plain_unique_name("https://example.com"));
        assert!(plain_segment("02OZ99LT_8kP-mirage-prime-glaive-prime-build"));
        assert!(!plain_segment("../api/x"));
        assert!(!plain_segment("x?y"));
    }

    #[test]
    fn reads_an_items_list() {
        let list = read_list(LIST);
        let paths: Vec<_> = list.iter().map(|v| v["path"].as_str().unwrap()).collect();
        assert_eq!(paths, ["Zt1qnzGVQA9c-rays-gloom-ember", "iTWopjQX-PiC-kuva-nukor-starkes-allrounder-build", "1yEfiJBGk9lB-dante-sterben-ist-keine-option", "02OZ99LT_8kP-mirage-prime-glaive-prime-build"]);
        // The first card's points and date are streamed in after it; the others carry them.
        assert_eq!(list[0]["votes"], 1);
        assert_eq!(list[0]["date"], "2026-10-31");
        assert_eq!(list[0]["author"], "Author Two");
        assert_eq!(list[0]["item"], "Ember Prime");
        assert_eq!(list[1]["votes"], 0);
        assert_eq!(list[1]["date"], "2026-11-01");
        assert_eq!(list[1]["title"], "Kuva Nukor - Starkes Allrounder Build");
        assert_eq!(list[1]["tags"], json!(["All-round", "Endurance", "Farming"]));
        assert_eq!(list[3]["url"], "https://noxsframe.com/builds/02OZ99LT_8kP-mirage-prime-glaive-prime-build");
    }

    /// Points and date are taken from the first `MAX_PARTS` streamed parts a card names, wherever
    /// among them they come; a card naming more has the rest left alone.
    #[test]
    fn a_card_naming_many_streamed_parts_has_only_the_first_looked_up() {
        let card = |parts: usize| {
            let names: String = (0..parts).map(|i| format!("<template id=\"P:{i:x}\"></template>")).collect();
            let bodies: String = (0..parts)
                .map(|i| match i + 1 == parts {
                    true => format!("<div hidden id=\"S:{i:x}\"><span title=\"7 points\">7</span> · 11/2/2026</div><script></script>"),
                    false => format!("<div hidden id=\"S:{i:x}\">words</div><script></script>"),
                })
                .collect();
            let list = read_list(&format!("<a href=\"/builds/abc-x\"><h3>X</h3>{names}</a>{bodies}"));
            (list[0]["votes"].clone(), list[0]["date"].clone())
        };
        for parts in [1, 3, MAX_PARTS] {
            assert_eq!(card(parts), (json!(7), json!("2026-11-02")), "{parts} parts");
        }
        assert_eq!(card(MAX_PARTS + 1), (Value::Null, Value::Null));
    }

    /// Pages made to be slow to read, half as large as MyOrbiter takes or more: each is read or
    /// refused in a moment, where most would take from half a minute to hours without the limits.
    /// The time allowed is long for a busy computer and an unoptimised build.
    #[test]
    fn a_crafted_page_keeps_no_core_busy() {
        let fill = |what: &str| what.repeat(MAX_PAGE as usize / 2 / what.len());
        let flight_of = |data: &str| format!("self.__next_f.push({})", json!([1, data]));
        let card = |inside: &str| format!("<a href=\"/builds/abc-x\"><h3>X</h3>{inside}</a>");
        let modes: String = (0..60_000u32)
            .map(|i| {
                let key: String = (0..4).map(|p| char::from(b'a' + (i / 26u32.pow(p) % 26) as u8)).collect();
                format!("<a title=\"Game mode\" href=\"/builds?mode={key}\">M</a>")
            })
            .collect();
        // A build page is read past its code only when that reads.
        let coded = |more: &str| flight_of(&format!("\"code\":\"{}\",{more}", code_in(&flight(NUKOR)).unwrap()));
        let nested = format!("{}[{}0]{}", "{\"a\":0,\"score\":".repeat(120), fill("0,"), "}".repeat(120));
        let pages: [(&str, String); 10] = [
            ("parts", card(&fill("<template id=\"P:1\"></template>"))),
            ("one part, over and over", format!("{}<div hidden id=\"S:1\">{}", card(&fill("<template id=\"P:1\"></template>")), fill("<i>"))),
            ("entities", format!("<a href=\"/builds/abc-x\"><h3>{}</h3></a>", fill("&"))),
            ("code rows", flight_of(&fill("\"code\":\"$1\","))),
            ("text rows", flight_of(&format!("\"code\":\"$1\",{}", fill("1:T")))),
            ("counters", coded(&fill("{\"a\":0,\"score\":"))),
            ("counters around one long list", coded(&nested)),
            ("modes", format!("{}{modes}", coded(""))),
            ("links whose text never ends", format!("{}{}", coded(""), fill("href=\"/builds?mode=a\">&&&&"))),
            ("modes whose text never ends", format!("{}<{}", coded(""), fill("title=\"Game mode\" href=\"/builds?mode=a\">&&&&"))),
        ];
        for (what, html) in pages {
            let (done, read) = std::sync::mpsc::channel();
            std::thread::spawn(move || {
                let _ = read_item_list(&html, "/Lotus/Powersuits/Example/ExampleFrame");
                let _ = read_build(&html, "abc-x");
                let _ = game_modes(&html);
                let _ = done.send(());
            });
            assert!(read.recv_timeout(Duration::from_secs(20)).is_ok(), "{what}: still being read after 20 s");
        }
    }

    /// A list page MyOrbiter can't read is an error, never "nobody has posted a build", and isn't
    /// kept; a list page that really lists none still reads as none. The stand-ins are written by
    /// hand, not saved from the site (no page with no builds was saved): `list-none.html` carries
    /// the site's page data naming the item, as its list pages do, and no card.
    #[test]
    fn a_list_page_that_cant_be_read_is_an_error_and_not_kept() {
        const NONE: &str = include_str!("../../tests/fixtures/noxsframe/list-none.html");
        const NOT_A_LIST: &str = include_str!("../../tests/fixtures/noxsframe/list-not-a-list.html");
        const OTHER: &str = include_str!("../../tests/fixtures/noxsframe/list-other-page.html");
        let item = "/Lotus/Powersuits/Example/ExampleFrame";
        assert_eq!(read_item_list(LIST, "/Lotus/Powersuits/Ember/EmberPrime").map(|l| l.len()), Ok(4), "cards: read whatever item");
        assert_eq!(read_item_list(NONE, item), Ok(vec![]), "the list page for this item, with none posted");
        assert_eq!(read_item_list(NONE, "/Lotus/Powersuits/Example/OtherFrame"), Err(UNREADABLE_LIST.into()), "another item's page");
        for (page, what) in [(NOT_A_LIST, "a consent page"), (OTHER, "another page of the site"), ("", "nothing"), ("<html><body><main></main></body></html>", "an empty main")] {
            assert_eq!(read_item_list(page, item), Err(UNREADABLE_LIST.into()), "{what}");
        }
        // Not kept: the next open asks again; a copy kept from before is shown, said to be old.
        let dir = std::env::temp_dir().join(format!("myorbiter-nox-unreadable-{}", std::process::id()));
        let path = cache_file(&dir, "list", item);
        let fetches = std::cell::Cell::new(0);
        let fetch = |page: &'static str| {
            let fetches = &fetches;
            move || {
                fetches.set(fetches.get() + 1);
                read_item_list(page, item).map(Value::Array)
            }
        };
        assert_eq!(cached_or_fetch(&path, false, false, fetch(NOT_A_LIST)), Err(UNREADABLE_LIST.into()));
        assert!(read_cache(&path).is_none(), "nothing kept");
        assert!(cached_or_fetch(&path, false, false, fetch(NOT_A_LIST)).is_err());
        assert_eq!(fetches.get(), 2, "asked again");
        let none = cached_or_fetch(&path, false, false, fetch(NONE)).unwrap();
        assert_eq!(none["data"], json!([]), "really none: kept as none");
        write_cache(&path, now_ms() - 8 * 86_400_000, &json!([{ "path": "kept" }]));
        let old = cached_or_fetch(&path, false, false, fetch(NOT_A_LIST)).unwrap();
        assert_eq!((old["stale"].as_bool(), old["error"].as_str(), old["data"][0]["path"].as_str()), (Some(true), Some(UNREADABLE_LIST), Some("kept")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A list page that reads as "no builds" where a list with builds is kept (card markup the
    /// reader no longer knows reads that way): the kept list stays on disk and is what's shown, said
    /// to be old, with the reason, whether the kept list was fresh (refresh pressed) or a week old.
    /// It's kept as checked now, so the page isn't asked for again within the week.
    /// An empty list over an empty one, or over nothing, is kept as before.
    #[test]
    fn a_list_page_with_no_builds_never_replaces_a_kept_list() {
        let dir = std::env::temp_dir().join(format!("myorbiter-nox-emptied-{}", std::process::id()));
        let path = cache_file(&dir, "list", "/Lotus/Powersuits/Example/ExampleFrame");
        let kept = json!([{ "path": "kept" }]);
        for (at, refresh, what) in [(now_ms(), true, "fresh, refresh pressed"), (now_ms() - 8 * 86_400_000, false, "a week and a day old")] {
            write_cache(&path, at, &kept);
            let got = cached_or_fetch(&path, refresh, false, || Ok(json!([]))).unwrap();
            assert_eq!((got["data"].clone(), got["fromCache"].as_bool(), got["stale"].as_bool()), (kept.clone(), Some(true), Some(true)), "{what}");
            assert_eq!((got["error"].as_str(), got["fetchedAt"].as_u64()), (Some(EMPTIED_LIST), Some(at)), "{what}");
            let (stamp, data) = read_cache(&path).unwrap();
            assert_eq!(data, kept, "{what}: the kept list stays");
            assert!(fresh(stamp, now_ms()), "{what}: checked now");
            // It holds its week: the next open asks nothing.
            let again = cached_or_fetch(&path, false, false, || -> Result<Value, String> { panic!("{what}: asked again") }).unwrap();
            assert_eq!((again["data"].clone(), again["fromCache"].as_bool()), (kept.clone(), Some(true)), "{what}");
        }
        // A list with builds still replaces it.
        let fresh_list = json!([{ "path": "new" }]);
        let got = cached_or_fetch(&path, true, false, || Ok(fresh_list.clone())).unwrap();
        assert_eq!((got["data"].clone(), read_cache(&path).map(|(_, d)| d)), (fresh_list.clone(), Some(fresh_list)));
        // Empty over empty: kept as before.
        write_cache(&path, now_ms() - 8 * 86_400_000, &json!([]));
        let got = cached_or_fetch(&path, false, false, || Ok(json!([]))).unwrap();
        assert_eq!((got["fromCache"].as_bool(), got["data"].clone()), (Some(false), json!([])));
        assert!(read_cache(&path).is_some_and(|(at, _)| fresh(at, now_ms())));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// After a check that found the page empty over a kept list, every later open within the week
    /// still says the list is a kept copy, dated when its builds were really read, with the
    /// reason; the page isn't asked for again within the week.
    #[test]
    fn a_kept_list_stays_a_copy_on_later_opens() {
        let dir = std::env::temp_dir().join(format!("myorbiter-nox-kept-copy-{}", std::process::id()));
        let path = cache_file(&dir, "list", "/Lotus/Powersuits/Example/ExampleFrame");
        let kept = json!([{ "path": "kept" }]);
        let read_at = now_ms() - 8 * 86_400_000;
        write_cache(&path, read_at, &kept);
        let check = cached_or_fetch(&path, false, false, || Ok(json!([]))).unwrap();
        assert_eq!((check["error"].as_str(), check["fetchedAt"].as_u64()), (Some(EMPTIED_LIST), Some(read_at)));
        for open in 0..2 {
            let later = cached_or_fetch(&path, false, false, || -> Result<Value, String> { panic!("asked again within the week") }).unwrap();
            assert_eq!(
                (later["data"].clone(), later["fromCache"].as_bool(), later["stale"].as_bool(), later["error"].as_str(), later["fetchedAt"].as_u64()),
                (kept.clone(), Some(true), Some(true), Some(EMPTIED_LIST), Some(read_at)),
                "open {open} after the check"
            );
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A kept copy through later checks, a failed download, a good page; old files and odd
    /// values; and the week's wait, which runs from the last check exactly as before.
    #[test]
    fn a_kept_copy_keeps_its_read_day_until_a_list_with_builds_comes() {
        let dir = std::env::temp_dir().join(format!("myorbiter-nox-kept-copy-2-{}", std::process::id()));
        let path = cache_file(&dir, "list", "/Lotus/Powersuits/Example/ExampleFrame");
        let kept = json!([{ "path": "kept" }]);
        let day = 86_400_000;
        let now = now_ms();
        let raw = |v: Value| std::fs::write(&path, serde_json::to_vec(&v).unwrap()).unwrap();
        std::fs::create_dir_all(&dir).unwrap();
        let fetches = std::cell::Cell::new(0);
        let empty = || {
            fetches.set(fetches.get() + 1);
            Ok(json!([]))
        };
        let copy = |got: &Value| (got["data"].clone(), got["stale"].as_bool(), got["error"].as_str().map(str::to_string), got["fetchedAt"].as_u64());

        // Checked 6 days ago, read 20 days ago: within the week, nothing asked; a copy from day -20.
        let read_at = now - 20 * day;
        raw(json!({ "fetchedAt": now - 6 * day, "readAt": read_at, "data": kept }));
        let got = cached_or_fetch(&path, false, false, empty).unwrap();
        assert_eq!((fetches.get(), copy(&got)), (0, (kept.clone(), Some(true), Some(EMPTIED_LIST.into()), Some(read_at))));
        // Checked 8 days ago: asked once; empty again, still the copy from day -20, checked now.
        raw(json!({ "fetchedAt": now - 8 * day, "readAt": read_at, "data": kept }));
        let got = cached_or_fetch(&path, false, false, empty).unwrap();
        assert_eq!((fetches.get(), copy(&got)), (1, (kept.clone(), Some(true), Some(EMPTIED_LIST.into()), Some(read_at))));
        let (stamp, again, data) = read_entry(&path).unwrap();
        assert!(fresh(stamp, now_ms()) && stamp >= now, "checked now");
        assert_eq!((again, data), (Some(read_at), kept.clone()), "the read day carried, not the last check's");
        // Refresh: asks at once (as before), empty again, the same read day.
        let got = cached_or_fetch(&path, true, false, empty).unwrap();
        assert_eq!((fetches.get(), got["fetchedAt"].as_u64()), (2, Some(read_at)));
        // Then within the week: nothing asked.
        cached_or_fetch(&path, false, false, empty).unwrap();
        assert_eq!(fetches.get(), 2);

        // A failed download over a kept copy past its week: the copy by its read day, with the
        // download's reason; the file stays as it was, so the next open asks again (as before).
        let before = json!({ "fetchedAt": now - 8 * day, "readAt": read_at, "data": kept });
        raw(before.clone());
        let got = cached_or_fetch(&path, false, false, || Err("Couldn't reach Nox's Frame".to_string())).unwrap();
        assert_eq!(copy(&got), (kept.clone(), Some(true), Some("Couldn't reach Nox's Frame".into()), Some(read_at)));
        assert_eq!(serde_json::from_slice::<Value>(&std::fs::read(&path).unwrap()).unwrap(), before, "unchanged");

        // A list with builds replaces it, and it's no copy any more.
        let new_list = json!([{ "path": "new" }]);
        let got = cached_or_fetch(&path, false, false, || Ok(new_list.clone())).unwrap();
        assert_eq!((got["fromCache"].as_bool(), got["stale"].as_bool(), got.get("error"), got["data"].clone()), (Some(false), Some(false), None, new_list.clone()));
        assert!(read_entry(&path).is_some_and(|(_, r, d)| r.is_none() && d == new_list));
        let got = cached_or_fetch(&path, false, false, || -> Result<Value, String> { panic!("asked again") }).unwrap();
        assert_eq!((got["stale"].as_bool(), got.get("error")), (Some(false), None));

        // A file written before `readAt` reads as before: fresh, no reason.
        let at = now - 2 * day;
        raw(json!({ "fetchedAt": at, "data": kept }));
        let got = cached_or_fetch(&path, false, false, || -> Result<Value, String> { panic!("asked again") }).unwrap();
        assert_eq!(copy(&got), (kept.clone(), Some(false), None, Some(at)));
        // A `readAt` that isn't a time, or is later than the check, counts as none.
        for odd in [json!("yesterday"), json!(now)] {
            raw(json!({ "fetchedAt": at, "readAt": odd, "data": kept }));
            let got = cached_or_fetch(&path, false, false, || -> Result<Value, String> { panic!("asked again") }).unwrap();
            assert_eq!(copy(&got), (kept.clone(), Some(false), None, Some(at)), "{odd}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn reads_a_build_whose_code_is_a_text_row() {
        let b = read_build(MIRAGE, "02OZ99LT_8kP-mirage-prime-glaive-prime-build").unwrap();
        assert_eq!(b["id"], "02OZ99LT_8kP");
        assert_eq!(b["title"], "Mirage Prime - Glaive Prime Build");
        assert_eq!(b["author"], "Author One");
        assert_eq!(b["modified"], "2026-11-01T10:17:41.148Z");
        assert_eq!(b["votes"], 0);
        assert_eq!(b["modes"], json!(["allround", "steelpath", "archon", "farming"]));
        assert_eq!(b["tags"], json!(["All-round", "Steel Path", "Archon Hunt", "Farming"]));
        assert_eq!(b["build"]["warframe"]["itemId"], "/Lotus/Powersuits/Harlequin/MiragePrime");
        assert_eq!(b["build"]["melee"]["itemId"], "/Lotus/Weapons/Tenno/Melee/Glaives/PrimeGlaive/PrimeGlaiveWeapon");
        assert!(b["code"].as_str().unwrap().starts_with("NFB1:eNr"));
    }

    #[test]
    fn a_page_naming_another_address_still_links_to_itself() {
        let page = MIRAGE.replace(
            "\"url\":\"https://noxsframe.com/builds/02OZ99LT_8kP-mirage-prime-glaive-prime-build\"",
            "\"url\":\"https://noxsframe.com.evil.example/login\"",
        );
        assert_ne!(page, MIRAGE, "the fixture names its own address");
        let b = read_build(&page, "02OZ99LT_8kP-mirage-prime-glaive-prime-build").unwrap();
        assert_eq!(b["url"], "https://noxsframe.com/builds/02OZ99LT_8kP-mirage-prime-glaive-prime-build");
    }

    #[test]
    fn reads_a_build_whose_code_is_inline() {
        let b = read_build(NUKOR, "iTWopjQX-PiC-kuva-nukor-starkes-allrounder-build").unwrap();
        assert_eq!(b["id"], "iTWopjQX-PiC");
        assert_eq!(b["build"]["secondary"]["itemId"], "/Lotus/Weapons/Grineer/KuvaLich/Secondaries/Nukor/KuvaNukor");
        assert_eq!(b["build"]["secondary"]["rank"], 40);
        assert_eq!(b["description"], Value::Null);
        assert_eq!(b["tags"], json!(["All-round", "Endurance", "Farming"]));
        assert_eq!(game_modes("<a href=\"/builds?mode=farming\">Farming</a>"), (vec![], vec![]), "only the build's own Game mode chips");
    }

    /// The JSON the page side is tested with (tests/fixtures/noxsframe/read.json) is what this
    /// reads from the saved pages. `NOX_WRITE_FIXTURE=1 cargo test` writes it anew.
    #[test]
    fn matches_the_page_sides_fixtures() {
        let read = json!({
            "list": read_list(LIST),
            "mirage": read_build(MIRAGE, "02OZ99LT_8kP-mirage-prime-glaive-prime-build").unwrap(),
            "nukor": read_build(NUKOR, "iTWopjQX-PiC-kuva-nukor-starkes-allrounder-build").unwrap(),
        });
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/noxsframe/read.json");
        if std::env::var_os("NOX_WRITE_FIXTURE").is_some() {
            std::fs::write(&path, serde_json::to_string_pretty(&read).unwrap() + "\n").unwrap();
        }
        let saved: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(saved, read);
    }

    #[test]
    fn build_codes() {
        let b = read_build(NUKOR, "iTWopjQX-PiC-x").unwrap();
        let code = b["code"].as_str().unwrap();
        assert_eq!(decode_code(code).unwrap(), b["build"]);
        assert_eq!(decode_code(&format!("  {code}\n")).unwrap(), b["build"], "pasted with spaces around");
        assert!(decode_code(&code[..code.len() - 40]).is_err(), "cut short");
        assert!(decode_code("NFB2:abc").unwrap_err().contains("newer"));
        assert!(decode_code("hello").unwrap_err().contains("not a Nox"));
    }

    #[test]
    fn the_cache_keeps_a_week_and_serves_old_answers_offline() {
        let now = now_ms();
        assert!(fresh(now - 6 * 86_400_000, now));
        assert!(!fresh(now - 8 * 86_400_000, now));
        assert!(!fresh(now + 3 * 86_400_000, now), "a date from the future doesn't count");

        let dir = std::env::temp_dir().join(format!("myorbiter-nox-test-{}", std::process::id()));
        let path = cache_file(&dir, "list", "/Lotus/Powersuits/Harlequin/MiragePrime");
        assert!(path.file_name().unwrap().to_str().unwrap().starts_with("list-_Lotus_Powersuits"));
        let fetches = std::cell::Cell::new(0);
        let fetch = || {
            fetches.set(fetches.get() + 1);
            Ok(json!(["a"]))
        };
        assert_eq!(cached_or_fetch(&path, false, true, fetch).unwrap(), Value::Null, "cached only: nothing yet, and no fetch");
        assert_eq!(fetches.get(), 0);
        let first = cached_or_fetch(&path, false, false, fetch).unwrap();
        assert_eq!((first["fromCache"].as_bool(), fetches.get()), (Some(false), 1));
        let again = cached_or_fetch(&path, false, false, fetch).unwrap();
        assert_eq!((again["fromCache"].as_bool(), fetches.get()), (Some(true), 1), "within the week: no fetch");
        let refreshed = cached_or_fetch(&path, true, false, fetch).unwrap();
        assert_eq!((refreshed["fromCache"].as_bool(), fetches.get()), (Some(false), 2), "refresh asks again");
        // Old and offline: the old answer, marked stale, with the reason.
        write_cache(&path, now - 9 * 86_400_000, &json!(["old"]));
        let offline = cached_or_fetch(&path, false, false, || Err("Couldn't reach Nox's Frame".to_string())).unwrap();
        assert_eq!((offline["stale"].as_bool(), offline["data"].clone()), (Some(true), json!(["old"])));
        assert!(offline["error"].is_string());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn html_text() {
        assert_eq!(text_of("Mirage Prime<!-- --> · <svg/> <!-- -->by Nox"), "Mirage Prime · by Nox");
        assert_eq!(unescape_html("Xata&#x27;s &amp; &lt;b&gt; &bogus; &"), "Xata's & <b> &bogus; &");
        assert_eq!(us_date("11/1/2026").as_deref(), Some("2026-11-01"));
        assert_eq!(us_date("13/1/2026"), None);
    }
}

/// Fuzzing Nox's Frame pages: the saved pages cut short, spliced with junk and odd Unicode, and
/// streamed parts with no end. Never a panic, and every build link stays on Nox's Frame.
#[cfg(test)]
mod fuzz {
    use super::*;

    const PAGES: [&str; 3] = [
        include_str!("../../tests/fixtures/noxsframe/list.html"),
        include_str!("../../tests/fixtures/noxsframe/build-mirage.html"),
        include_str!("../../tests/fixtures/noxsframe/build-nukor.html"),
    ];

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

    fn boundary(s: &str, mut at: usize) -> usize {
        at = at.min(s.len());
        while !s.is_char_boundary(at) {
            at -= 1;
        }
        at
    }

    fn mutate(r: &mut Rng, page: &str) -> String {
        let mut s = page.to_string();
        for _ in 0..r.below(6) {
            let junk = ["\u{00E9}", "\u{1F600}", "\u{202E}", "<", ">", "\"", "</a>", "<h3>", "href=\"/builds/x\"", "<template id=\"P:1f\">", "<div hidden id=\"S:1f\">", "NFB1:", "&amp;", "&#x", "\u{0000}", "</div><script"][r.below(16)];
            match r.below(3) {
                0 => {
                    let at = boundary(&s, r.below(s.len() + 1));
                    s.insert_str(at, junk);
                }
                1 => {
                    let at = boundary(&s, r.below(s.len() + 1));
                    s.truncate(at);
                }
                _ => {
                    let (a, b) = (boundary(&s, r.below(s.len() + 1)), boundary(&s, r.below(s.len() + 1)));
                    let (a, b) = (a.min(b), a.max(b));
                    s.replace_range(a..b, "");
                }
            }
        }
        s
    }

    fn check(html: &str, label: &str) {
        for b in read_list(html) {
            let url = b["url"].as_str().unwrap_or("");
            assert!(url.starts_with("https://www.noxsframe.com/builds/") || url.starts_with(&build_url("")), "{label}: {url}");
        }
        let _ = read_item_list(html, "/Lotus/Powersuits/Harlequin/MiragePrime");
        let f = flight(html);
        if let Some(code) = code_in(&f) {
            let _ = decode_code(&code);
        }
        let _ = read_build(html, "x");
        let _ = game_modes(html);
        let _ = text_of(html);
        let _ = unescape_html(html);
        let _ = points_and_date(html);
        for w in html.split_whitespace().take(200) {
            let _ = us_date(w);
        }
    }

    #[test]
    fn mutated_pages_never_panic_and_links_stay_on_the_site() {
        for seed in 0..1500u64 {
            let mut r = Rng(0x5EED_0000 + seed * 7919);
            let page = PAGES[r.below(PAGES.len())];
            check(&mutate(&mut r, page), &format!("seed {seed}"));
        }
    }

    #[test]
    fn a_streamed_part_with_no_end_and_wide_characters_never_panics() {
        // A card whose points arrive in a streamed part that never closes, with characters of
        // every width around the 20,000-byte mark where the reader stops looking.
        for pad in 0..8usize {
            // `pad` ASCII bytes first, so the 20,000th byte falls at every offset inside a
            // two- and a four-byte character.
            let filler: String = "x".repeat(pad) + &"é😀a".chars().cycle().take(20_000).collect::<String>();
            let html = format!(
                "<a href=\"/builds/abc-def\"><h3>Build</h3><template id=\"P:1f\"></template></a><div hidden id=\"S:1f\">{filler}"
            );
            check(&html, &format!("pad {pad}"));
            let _ = is_turned_away(200, &html);
        }
        // A script tag closed by its own </script>, with no '>' before it.
        check("<script type=\"application/ld+json\"</script>", "ld+json without a body");
    }
}
