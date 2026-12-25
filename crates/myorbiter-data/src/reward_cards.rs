//! The reward card reads TennoScope kept for Settings › Developer options: a picture of each card
//! title that read poorly and a text file beside it, in `reward-cards` under its data folder
//! (`tennoscope/app/src-tauri/src/reward_cards.rs` writes them). Read-only here: TennoScope alone
//! keeps, ages out and removes them.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

/// The subfolder of TennoScope's data folder.
pub const FOLDER: &str = "reward-cards";

/// One kept read, as its text file says.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct KeptRead {
    /// UTC, as TennoScope named it: `20261213T155058.123Z`.
    pub time: String,
    /// What Tesseract read, line breaks and all.
    pub raw: String,
    /// The reward it matched best, if any.
    #[serde(rename = "match")]
    pub matched: Option<String>,
    pub score: Option<f64>,
    pub cards: Option<u32>,
    pub slot: Option<u32>,
    /// `1920x1080`.
    pub screen: Option<String>,
}

/// The folder the kept reads are in, under TennoScope's data folder `data`.
pub fn folder(data: &Path) -> PathBuf {
    data.join(FOLDER)
}

/// The newest `limit` kept reads in `folder`, newest first. A text file that cannot be read is
/// left out; no folder is no reads.
pub fn newest(folder: &Path, limit: usize) -> Vec<KeptRead> {
    let Ok(entries) = fs::read_dir(folder) else {
        return Vec::new();
    };
    let mut texts = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "txt"))
        .collect::<Vec<_>>();
    // The names start with the UTC time, so the last in order is the newest.
    texts.sort();
    texts
        .iter()
        .rev()
        .filter_map(|path| fs::read_to_string(path).ok())
        .filter_map(|text| parse(&text))
        .take(limit)
        .collect()
}

/// One text file: `key: value` lines, the texts as JSON strings, `none` for no match.
pub fn parse(text: &str) -> Option<KeptRead> {
    let field = |key: &str| {
        text.lines()
            .find_map(|line| line.strip_prefix(key)?.strip_prefix(": "))
    };
    let quoted = |key: &str| field(key).and_then(|value| serde_json::from_str::<String>(value).ok());
    Some(KeptRead {
        time: field("time")?.to_owned(),
        raw: quoted("raw")?,
        matched: quoted("match"),
        score: field("score").and_then(|value| value.parse().ok()),
        cards: field("cards").and_then(|value| value.parse().ok()),
        slot: field("slot").and_then(|value| value.parse().ok()),
        screen: field("screen").map(str::to_owned),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const FILE: &str = "time: 20261213T155058.123Z\nraw: \"Forma\\nBlueprlnt\"\nmatch: \"Forma Blueprint\"\nscore: 0.810\ncards: 4\nslot: 2\nscreen: 1920x1080\n";

    #[test]
    fn a_text_file_reads_back() {
        let read = parse(FILE).unwrap();
        assert_eq!(read.time, "20261213T155058.123Z");
        assert_eq!(read.raw, "Forma\nBlueprlnt");
        assert_eq!(read.matched.as_deref(), Some("Forma Blueprint"));
        assert_eq!(read.score, Some(0.81));
        assert_eq!((read.cards, read.slot), (Some(4), Some(2)));
        assert_eq!(read.screen.as_deref(), Some("1920x1080"));
        let none = parse("time: t\nraw: \"x\"\nmatch: none\nscore: none\n").unwrap();
        assert_eq!((none.matched, none.score), (None, None));
        assert!(parse("raw: \"x\"\n").is_none(), "no time");
    }

    #[test]
    fn the_newest_come_first_and_no_more_than_asked() {
        let dir = std::env::temp_dir().join(format!("myorbiter-kept-reads-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        for n in 0..25 {
            let stamp = format!("20261213T1550{n:02}.000Z");
            fs::write(dir.join(format!("{stamp}-c4-s0.txt")), FILE.replace("20261213T155058.123Z", &stamp)).unwrap();
            fs::write(dir.join(format!("{stamp}-c4-s0.png")), b"png").unwrap();
        }
        let reads = newest(&dir, 20);
        assert_eq!(reads.len(), 20);
        assert_eq!(reads[0].time, "20261213T155024.000Z");
        assert_eq!(reads[19].time, "20261213T155005.000Z");
        assert!(newest(&dir.join("missing"), 20).is_empty());
        fs::remove_dir_all(&dir).unwrap();
    }
}
