//! Reads back the relic reward screens TennoScope has read, from its own log file.
//!
//! A patched TennoScope reads the cards off every reward screen and logs each reading once, in
//! UTC, with the squad's relics:
//!
//! ```text
//! [2026-10-13][12:12:29][app_lib::reward_recognition][INFO] reward: published cards=["Bronco Prime Blueprint" 0.95, "Forma Blueprint" 1.00] pool=22 relics=["T3VoidProjectionYareliPrimeABronze", "T2VoidProjectionStyanaxPrimeDPlatinum"]
//! ```
//!
//! A screen it couldn't read leaves a `read failed` warning instead: still a screen (and so a
//! fissure round's worth of time), just without its cards. Read-only; the log is TennoScope's.
//!
//! The lines carry the logging module's path. It reads `app_lib::reward_recognition` while the
//! code lives in TennoScope's app crate, and `game_watch::reward_recognition` once that code is in
//! its own `game_watch` crate; both are read, since rotated logs keep the old name.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

/// A screen's cards, under either module path (see the module comment).
const PUBLISHED: [&str; 2] = [
    "][app_lib::reward_recognition][INFO] reward: published cards=[",
    "][game_watch::reward_recognition][INFO] reward: published cards=[",
];
/// A screen that couldn't be read, under either module path.
const READ_FAILED: [&str; 2] = [
    "][app_lib::reward_recognition][WARN] [DEBUG-recognition] read failed",
    "][game_watch::reward_recognition][WARN] [DEBUG-recognition] read failed",
];
const PROJECTION_PREFIX: &str = "/Lotus/Types/Game/Projections/";
/// TennoScope logs a screen once, but a screen it read again (a second look while it stayed up,
/// or a failed read before the good one) lands within this many seconds of the first.
const SAME_SCREEN_SECS: i64 = 90;
/// The most of one log file read. TennoScope moves its log aside at 5 MB and keeps three
/// (`max_file_size`, `KeepSome(3)` in its setup), so a real one is never much past 5 MB; a file
/// larger than this under one of its names isn't its log, and is passed over.
const LOG_MAX: u64 = 64 << 20;

/// One relic reward screen TennoScope saw.
#[derive(Clone, Debug, Default, Serialize, PartialEq)]
pub struct LoggedScreen {
    /// Unix milliseconds (the log's clock is UTC, to the second).
    pub at: i64,
    /// The cards as read, in screen order; empty when the screen couldn't be read.
    pub cards: Vec<String>,
    /// The squad's relics, as full projection paths (their refinement is the last word).
    pub relics: Vec<String>,
}

/// Every reward screen in TennoScope's logs (the current file and the ones it rotated out),
/// oldest first. Logs that can't be read are skipped: this is history, not something to fail on.
pub fn read_reward_logs(dirs: &[PathBuf]) -> Vec<LoggedScreen> {
    reward_logs_since_with(dirs, None, &mut |f| crate::read_capped(f, LOG_MAX)).screens.unwrap_or_default()
}

/// A pass over TennoScope's logs: what they are now (`key`), and the screens in them, or `None`
/// when they are as they were at the pass whose key was given.
#[derive(Clone, Debug, Default, Serialize, PartialEq)]
pub struct LoggedScreens {
    pub key: String,
    pub screens: Option<Vec<LoggedScreen>>,
}

/// `read_reward_logs`, skipped when the logs are as they were at the pass whose key is `since`.
pub fn reward_logs_since(dirs: &[PathBuf], since: Option<&str>) -> LoggedScreens {
    reward_logs_since_with(dirs, since, &mut |f| crate::read_capped(f, LOG_MAX))
}

/// `reward_logs_since`, each file read with `read`. The key is every log file's name, size and
/// time: a file that grew, one rotated out and a new one each change it, and then every file is
/// read whole, as without a key. Empty when a file couldn't be looked at or read, so the next pass
/// reads again.
fn reward_logs_since_with(dirs: &[PathBuf], since: Option<&str>, read: &mut dyn FnMut(&Path) -> std::io::Result<Vec<u8>>) -> LoggedScreens {
    use std::hash::{Hash, Hasher};
    let files = log_files(dirs);
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    let mut known = true;
    for file in &files {
        match fs::metadata(file).and_then(|m| Ok((m.len(), m.modified()?))) {
            Ok(stamp) => (file, stamp).hash(&mut hasher),
            Err(_) => known = false,
        }
    }
    let mut key = if known && !files.is_empty() { format!("{}:{:016x}", files.len(), hasher.finish()) } else { String::new() };
    if !key.is_empty() && since == Some(key.as_str()) {
        return LoggedScreens { key, screens: None };
    }
    let mut screens = Vec::new();
    for file in &files {
        match read(file) {
            Ok(bytes) => screens.extend(parse_reward_log(&String::from_utf8_lossy(&bytes))),
            Err(_) => key.clear(),
        }
    }
    screens.sort_by_key(|s| s.at);
    LoggedScreens { key, screens: Some(merge_repeats(screens)) }
}

/// TennoScope's log files: those in the first of `dirs` that has any.
fn log_files(dirs: &[PathBuf]) -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = Vec::new();
    for dir in dirs {
        let Ok(entries) = fs::read_dir(dir) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if name.starts_with("tennoscope") && name.ends_with(".log") && !files.contains(&path) {
                files.push(path);
            }
        }
        if !files.is_empty() {
            break;
        }
    }
    // In one order whatever order the folder lists them in, for `reward_logs_since`'s key.
    files.sort();
    files
}

/// The log folders to look in: `<data dir>/logs`, the default TennoScope folder's, and where
/// Tauri keeps an app's logs on Windows (`%LOCALAPPDATA%\<id>\logs`, not beside its data in
/// `%APPDATA%`).
pub fn reward_log_dirs(data_dir: &Path) -> Vec<PathBuf> {
    let mut dirs = vec![data_dir.join("logs")];
    let mut more: Vec<PathBuf> = crate::default_tennoscope_dir().map(|d| d.join("logs")).into_iter().collect();
    if cfg!(windows) {
        if let Some(local) = std::env::var_os("LOCALAPPDATA").filter(|v| !v.is_empty()) {
            more.push(PathBuf::from(local).join("io.github.deftera186.tennoscope").join("logs"));
        }
    }
    for d in more {
        if !dirs.contains(&d) {
            dirs.push(d);
        }
    }
    dirs
}

const START_FAILED: &str = "Failed to setup app: ";

/// TennoScope failing as it starts: when (Unix ms, UTC) and why, in its own words.
#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct StartFailure {
    pub at: i64,
    pub message: String,
}

/// The last time TennoScope's log says it failed to start, from the end of its current log
/// (`tennoscope.log` in the first folder that has one). A panic in its setup is logged as a line
/// with the time, then the message on the next line.
pub fn last_start_failure(dirs: &[PathBuf]) -> Option<StartFailure> {
    use std::io::{Read, Seek, SeekFrom};
    let file = dirs.iter().map(|d| d.join("tennoscope.log")).find(|p| p.is_file())?;
    let mut f = fs::File::open(file).ok()?;
    let len = f.metadata().ok()?.len();
    // The end is enough: the latest failure is what matters.
    f.seek(SeekFrom::Start(len.saturating_sub(64 * 1024))).ok()?;
    let mut bytes = Vec::new();
    f.read_to_end(&mut bytes).ok()?;
    start_failure_in(&String::from_utf8_lossy(&bytes))
}

/// The last start failure in a stretch of log text.
pub fn start_failure_in(text: &str) -> Option<StartFailure> {
    let mut at = None;
    let mut found = None;
    for line in text.lines() {
        if let Some(t) = line_time(line) {
            at = Some(t);
        }
        if let (Some(i), Some(t)) = (line.find(START_FAILED), at) {
            let msg = line[i + START_FAILED.len()..].trim();
            let msg = msg.strip_prefix("error encountered during setup hook: ").unwrap_or(msg);
            found = Some(StartFailure { at: t, message: msg.to_string() });
        }
    }
    found
}

/// The screens in one log's text, in file order (repeats not yet merged).
pub fn parse_reward_log(text: &str) -> Vec<LoggedScreen> {
    text.lines().filter_map(parse_line).collect()
}

fn parse_line(line: &str) -> Option<LoggedScreen> {
    let published = PUBLISHED.iter().find_map(|p| line.split_once(p)).map(|(_, rest)| rest);
    if published.is_none() && !READ_FAILED.iter().any(|f| line.contains(f)) {
        return None;
    }
    let at = line_time(line)?;
    let Some(rest) = published else {
        return Some(LoggedScreen { at, ..Default::default() });
    };
    let (cards, rest) = rest.split_once("] pool=")?;
    let relics = rest
        .split_once("relics=[")
        .map(|(_, r)| quoted(r.trim_end().trim_end_matches(']')))
        .unwrap_or_default()
        .into_iter()
        .filter(|r| r.contains("VoidProjection"))
        .map(|r| if r.starts_with('/') { r } else { format!("{PROJECTION_PREFIX}{r}") })
        .collect();
    Some(LoggedScreen { at, cards: quoted(cards), relics })
}

/// The double-quoted strings in a Rust `{:?}` list, unescaped (`\"` and `\\`).
fn quoted(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut chars = s.chars();
    while let Some(c) = chars.next() {
        if c != '"' {
            continue;
        }
        let mut item = String::new();
        let mut closed = false;
        while let Some(c) = chars.next() {
            match c {
                '\\' => {
                    if let Some(next) = chars.next() {
                        item.push(next);
                    }
                }
                '"' => {
                    closed = true;
                    break;
                }
                c => item.push(c),
            }
        }
        if closed && !item.trim().is_empty() {
            out.push(item.trim().to_string());
        }
    }
    out
}

/// `[2026-10-13][12:12:29]…` → Unix milliseconds (UTC).
fn line_time(line: &str) -> Option<i64> {
    let b = line.as_bytes();
    if b.len() < 22 || b[0] != b'[' || b[11] != b']' || b[12] != b'[' || b[21] != b']' {
        return None;
    }
    let num = |s: &str| s.parse::<i64>().ok();
    let (y, mo, d) = (num(line.get(1..5)?)?, num(line.get(6..8)?)?, num(line.get(9..11)?)?);
    let (h, mi, s) = (num(line.get(13..15)?)?, num(line.get(16..18)?)?, num(line.get(19..21)?)?);
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || s > 60 {
        return None;
    }
    Some((days_from_civil(y, mo, d) * 86_400 + h * 3_600 + mi * 60 + s) * 1_000)
}

/// Days since 1970-01-01 for a proleptic Gregorian date (Howard Hinnant's algorithm).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// One entry per screen: a reading close after another is the same screen, and the one with
/// cards wins (a failed read followed by a good one, or the same cards logged twice).
fn merge_repeats(screens: Vec<LoggedScreen>) -> Vec<LoggedScreen> {
    let mut out: Vec<LoggedScreen> = Vec::with_capacity(screens.len());
    for s in screens {
        if let Some(last) = out.last_mut() {
            // Close in time and nothing that says otherwise: the same cards, or one reading
            // failed, from the same squad's relics when both list them. Two different good
            // readings are two screens (a quick fissure run).
            let same_relics = last.relics.is_empty() || s.relics.is_empty() || last.relics == s.relics;
            let same_cards = last.cards == s.cards || last.cards.is_empty() || s.cards.is_empty();
            if s.at - last.at < SAME_SCREEN_SECS * 1_000 && same_cards && same_relics {
                if last.cards.is_empty() && !s.cards.is_empty() {
                    *last = s;
                }
                continue;
            }
        }
        out.push(s);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn start_failures_are_read_with_their_time() {
        let log = "[2026-11-02][18:50:41][warframe_acquisition::orchestrator][INFO] acquisition: decode ok entries=3343\n\
[2026-11-02][19:06:00][app_lib][ERROR] [DEBUG-kiosk] panic in thread main: panicked at /x/tauri-2.11.5/src/app.rs:1425:11:\n\
Failed to setup app: error encountered during setup hook: local store operation failed: database schema version 5 is not supported\n";
        let f = start_failure_in(log).unwrap();
        assert_eq!(f.message, "local store operation failed: database schema version 5 is not supported");
        assert_eq!(f.at, line_time("[2026-11-02][19:06:00]").unwrap());
        assert_eq!(start_failure_in("[2026-11-02][18:50:41][x][INFO] fine\n"), None);
    }

    #[test]
    fn quick_runs_stay_separate_screens() {
        let screen = |at: i64, cards: &[&str], relics: &[&str]| LoggedScreen { at, cards: cards.iter().map(|c| c.to_string()).collect(), relics: relics.iter().map(|r| r.to_string()).collect() };
        let merged = merge_repeats(vec![
            screen(0, &[], &["A"]),
            screen(5_000, &["Forma Blueprint"], &["A"]),
            // 40 s later, other cards: the next run.
            screen(45_000, &["Bronco Prime Barrel"], &["A"]),
            // The same cards again: a second look at that screen.
            screen(50_000, &["Bronco Prime Barrel"], &["A"]),
            // A failed read with other relics: another squad's screen.
            screen(60_000, &[], &["B"]),
        ]);
        assert_eq!(merged.iter().map(|s| s.cards.join(",")).collect::<Vec<_>>(), vec!["Forma Blueprint", "Bronco Prime Barrel", ""]);
    }

    const GOOD: &str = r#"[2026-10-13][12:12:29][app_lib::reward_recognition][INFO] reward: published cards=["Bronco Prime Blueprint" 0.95, "Vadarya Prime Barrel" 1.00, "Forma Blueprint" 1.00] pool=22 relics=["T3VoidProjectionYareliPrimeABronze", "T2VoidProjectionStyanaxPrimeDPlatinum"]"#;

    /// A named pipe under a log's name, planted in the data folder: passed over at once, and the
    /// real log beside it still read.
    #[cfg(unix)]
    #[test]
    fn a_pipe_named_like_the_log_is_passed_over_at_once() {
        let dir = std::env::temp_dir().join(format!("myorbiter-reward-fifo-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        crate::test_support::fifo(&dir.join("tennoscope.log"));
        fs::write(dir.join("tennoscope_2026-10-13.log"), format!("{GOOD}\n")).unwrap();
        let dirs = vec![dir.clone()];
        let screens = crate::test_support::within(move || read_reward_logs(&dirs)).expect("returns at once");
        assert_eq!(screens.len(), 1);
        fs::remove_dir_all(&dir).ok();
    }

    /// A file far larger than TennoScope ever writes, under a log's name: not read.
    #[test]
    fn a_log_past_the_cap_is_passed_over() {
        let dir = std::env::temp_dir().join(format!("myorbiter-reward-big-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let big = dir.join("tennoscope.log");
        // Sparse: the screen's line after LOG_MAX bytes of nothing.
        let mut f = fs::File::create(&big).unwrap();
        use std::io::{Seek, Write};
        f.seek(std::io::SeekFrom::Start(LOG_MAX)).unwrap();
        f.write_all(format!("\n{GOOD}\n").as_bytes()).unwrap();
        drop(f);
        assert!(read_reward_logs(&[dir.clone()]).is_empty());
        // At the cap and under, read as before.
        fs::write(&big, format!("{GOOD}\n")).unwrap();
        assert_eq!(read_reward_logs(&[dir.clone()]).len(), 1);
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn reads_a_published_screen() {
        let s = parse_reward_log(GOOD);
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].cards, vec!["Bronco Prime Blueprint", "Vadarya Prime Barrel", "Forma Blueprint"]);
        assert_eq!(s[0].relics, vec![
            "/Lotus/Types/Game/Projections/T3VoidProjectionYareliPrimeABronze",
            "/Lotus/Types/Game/Projections/T2VoidProjectionStyanaxPrimeDPlatinum"
        ]);
        // 2026-10-13 12:12:29 UTC
        assert_eq!(s[0].at, 1_791_893_549_000);
    }

    #[test]
    fn a_failed_read_is_a_screen_without_cards() {
        let s = parse_reward_log("[2026-10-18][09:24:19][app_lib::reward_recognition][WARN] [DEBUG-recognition] read failed: a reward card read as blank");
        assert_eq!(s.len(), 1);
        assert!(s[0].cards.is_empty() && s[0].relics.is_empty());
    }

    #[test]
    fn ignores_everything_else() {
        let text = "[2026-10-13][11:58:17][app_core][INFO] health: game process ready\n\
                    [2026-10-13][12:06:58][app_lib::reward_capture][INFO] [DEBUG-capture] rect source x11\n\
                    not a log line at all\n\
                    [2026-13-40][12:12:29][app_lib::reward_recognition][INFO] reward: published cards=[\"X\" 1.00] pool=1 relics=[]";
        assert!(parse_reward_log(text).is_empty());
    }

    #[test]
    fn reads_screens_under_the_game_watch_name() {
        let good = GOOD.replace("[app_lib::", "[game_watch::");
        assert_eq!(parse_reward_log(&good), parse_reward_log(GOOD));
        let s = parse_reward_log(&good);
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].cards, vec!["Bronco Prime Blueprint", "Vadarya Prime Barrel", "Forma Blueprint"]);
        assert_eq!(s[0].at, 1_791_893_549_000);
        let failed = parse_reward_log("[2026-10-18][09:24:19][game_watch::reward_recognition][WARN] [DEBUG-recognition] read failed: x");
        assert_eq!(failed.len(), 1);
        assert!(failed[0].cards.is_empty() && failed[0].relics.is_empty());
        // A log that spans the rename holds both names, in file order.
        let both = format!("{GOOD}\n{}", GOOD.replace("[12:12:29][app_lib::", "[12:20:00][game_watch::"));
        let s = parse_reward_log(&both);
        assert_eq!(s.iter().map(|s| s.at).collect::<Vec<_>>(), vec![1_791_893_549_000, 1_791_894_000_000]);
    }

    #[test]
    fn still_reads_screens_under_the_app_lib_name() {
        let s = parse_reward_log(GOOD);
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].cards.len(), 3);
        assert_eq!(s[0].relics.len(), 2);
        assert_eq!(parse_reward_log("[2026-10-18][09:24:19][app_lib::reward_recognition][WARN] [DEBUG-recognition] read failed: x").len(), 1);
    }

    #[test]
    fn ignores_screens_under_any_other_name() {
        for name in ["tennoscope::reward_recognition", "game_watch::reward_capture", "game_watch", "app_lib", "xgame_watch::reward_recognition"] {
            let line = GOOD.replace("[app_lib::reward_recognition]", &format!("[{name}]"));
            assert!(parse_reward_log(&line).is_empty(), "{name}");
            let failed = format!("[2026-10-18][09:24:19][{name}][WARN] [DEBUG-recognition] read failed: x");
            assert!(parse_reward_log(&failed).is_empty(), "{name}");
        }
    }

    #[test]
    fn a_screen_read_twice_is_one_screen() {
        let failed = "[2026-10-13][12:12:20][app_lib::reward_recognition][WARN] [DEBUG-recognition] read failed: x";
        let again = GOOD.replace("12:12:29", "12:12:31");
        let next = GOOD.replace("12:12:29", "12:16:40");
        let screens = merge_repeats(parse_reward_log(&format!("{failed}\n{GOOD}\n{again}\n{next}")));
        assert_eq!(screens.len(), 2);
        assert_eq!(screens[0].cards.len(), 3, "the good read replaces the failed one");
        assert_eq!(screens[1].at - screens[0].at, (4 * 60 + 11) * 1000);
    }

    #[test]
    fn unescapes_names() {
        assert_eq!(quoted(r#""A \"quoted\" name" 1.00, "" 0.5, "B" 0.9"#), vec![r#"A "quoted" name"#, "B"]);
    }

    /// A pass every 10 minutes: one where no log file's size or time changed reads nothing and says
    /// so; a file that grew, a log rotated and a new file are read as before, so no screen that a
    /// whole read finds is missed. Reads counted with the reader.
    #[test]
    fn a_pass_reads_nothing_when_no_log_changed() {
        let dir = std::env::temp_dir().join(format!("myorbiter-reward-since-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let dirs = [dir.join("missing"), dir.clone()];
        let at = |t: &str| GOOD.replace("12:12:29", t);
        fs::write(dir.join("tennoscope_2026-10-12.log"), format!("{GOOD}\n")).unwrap();
        fs::write(dir.join("tennoscope.log"), format!("{}\n", at("13:00:00"))).unwrap();
        let mut reads = 0;
        let mut pass = |since: Option<&str>| reward_logs_since_with(&dirs, since, &mut |f| { reads += 1; crate::read_capped(f, LOG_MAX) });
        let first = pass(None);
        assert_eq!(first.screens.as_ref().map(Vec::len), Some(2));
        let second = pass(Some(&first.key));
        let third = pass(Some(&second.key));
        drop(pass);
        assert_eq!(reads, 2, "three passes with nothing changed read the two files once");
        assert_eq!((second.screens, third.screens), (None, None), "and say nothing changed");
        assert_eq!(second.key, first.key);

        // Each change, read as a whole read reads it: the same screens, the new one among them.
        let changes: [(&str, &dyn Fn()); 3] = [
            ("a file that grew", &|| {
                let mut f = fs::OpenOptions::new().append(true).open(dir.join("tennoscope.log")).unwrap();
                use std::io::Write;
                writeln!(f, "{}", at("13:10:00")).unwrap();
            }),
            ("a log rotated", &|| {
                fs::rename(dir.join("tennoscope.log"), dir.join("tennoscope_2026-10-13.log")).unwrap();
                fs::write(dir.join("tennoscope.log"), format!("{}\n", at("13:20:00"))).unwrap();
            }),
            ("a new file", &|| fs::write(dir.join("tennoscope_extra.log"), format!("{}\n", at("13:30:00"))).unwrap()),
        ];
        let mut key = first.key;
        let mut count = 2;
        for (what, change) in changes {
            change();
            count += 1;
            let after = reward_logs_since(&dirs, Some(&key));
            let screens = after.screens.unwrap_or_else(|| panic!("{what}: read"));
            assert_eq!(screens, read_reward_logs(&dirs), "{what}: as a whole read");
            assert_eq!(screens.len(), count, "{what}: the new screen found");
            assert_ne!(after.key, key, "{what}");
            key = after.key;
            assert_eq!(reward_logs_since(&dirs, Some(&key)).screens, None, "{what}: then nothing until the next change");
        }
        // A file that can't be read isn't passed over at the next pass: no key is given.
        let mut failing = |_: &Path| Err(std::io::Error::other("locked"));
        let failed = reward_logs_since_with(&dirs, None, &mut failing);
        assert!(failed.key.is_empty());
        assert!(reward_logs_since(&dirs, Some(&failed.key)).screens.is_some());
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn reads_rotated_logs_oldest_first() {
        let dir = std::env::temp_dir().join(format!("myorbiter-reward-log-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("tennoscope.log"), GOOD.replace("12:12:29", "13:00:00")).unwrap();
        fs::write(dir.join("tennoscope_2026-10-12.log"), GOOD).unwrap();
        fs::write(dir.join("other.log"), GOOD.replace("12:12:29", "14:00:00")).unwrap();
        let screens = read_reward_logs(&[dir.join("missing"), dir.clone()]);
        fs::remove_dir_all(&dir).ok();
        assert_eq!(screens.len(), 2);
        assert!(screens[0].at < screens[1].at);
    }
}

/// Fuzzing TennoScope's log as MyOrbiter reads it: random, cut-short and garbled lines around real
/// ones. Never a panic, never a screen without a real time, never a relic that isn't one.
#[cfg(test)]
mod fuzz {
    use super::*;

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

    const LINES: &[&str] = &[
        r#"[2026-10-13][12:12:29][app_lib::reward_recognition][INFO] reward: published cards=["Bronco Prime Blueprint" 0.95, "Vadarya Prime Barrel" 1.00] pool=22 relics=["T3VoidProjectionYareliPrimeABronze", "/Lotus/Types/Game/Projections/T2VoidProjectionStyanaxPrimeDPlatinum", "NotARelic"]"#,
        "[2026-10-13][12:12:31][app_lib::reward_recognition][WARN] [DEBUG-recognition] read failed",
        "[2026-10-13][12:12:40][app][ERROR] Failed to setup app: error encountered during setup hook: no display",
        r#"[2026-10-13][12:12:29][app_lib::reward_recognition][INFO] reward: published cards=["Unclosed \"quote] pool=1"#,
        r#"[9999-99-99][99:99:99][app_lib::reward_recognition][INFO] reward: published cards=["X"] pool=1"#,
        r#"[2026-1X-13][12:12:29][app_lib::reward_recognition][INFO] reward: published cards=["X"] pool=1"#,
        r#"[2026-10-13][12:12:29]][app_lib::reward_recognition][INFO] reward: published cards=["\\"] pool=1 relics=["#,
        "[ü026-10-13][12:12:29][app_lib::reward_recognition][WARN] [DEBUG-recognition] read failed",
        "\u{202E}[2026-10-13][12:12:29]",
        "",
    ];

    #[test]
    fn random_logs_never_panic_or_invent_screens() {
        for seed in 0..2000u64 {
            let mut r = Rng(0x5EED_0000 + seed * 7919);
            let mut text = String::new();
            for _ in 0..r.below(30) {
                let mut l = LINES[r.below(LINES.len())].to_string();
                if r.below(5) == 0 && !l.is_empty() {
                    let mut at = r.below(l.len());
                    while !l.is_char_boundary(at) {
                        at -= 1;
                    }
                    l.truncate(at);
                }
                if r.below(10) == 0 {
                    l = (0..r.below(60)).map(|_| ['[', ']', '"', '\\', '1', '-', ':', 'é', '\u{E000}', ' '][r.below(10)]).collect();
                }
                text.push_str(&l);
                text.push_str(["\n", "\r\n", "\r"][r.below(3)]);
            }
            let screens = merge_repeats(parse_reward_log(&text));
            for s in &screens {
                assert!(s.at > 0 && s.at < 253_402_300_800_000, "seed {seed}: time {}", s.at);
                assert!(s.cards.iter().all(|c| !c.trim().is_empty()), "seed {seed}: {:?}", s.cards);
                assert!(s.relics.iter().all(|x| x.starts_with(PROJECTION_PREFIX) && x.contains("VoidProjection")), "seed {seed}: {:?}", s.relics);
            }
            if let Some(f) = start_failure_in(&text) {
                assert!(f.at > 0, "seed {seed}");
            }
        }
    }
}
