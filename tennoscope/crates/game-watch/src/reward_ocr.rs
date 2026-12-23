//! Read the four relic reward cards off the screen.
//!
//! This is the only source for the four cards. Memory cannot attribute them: the rewards are
//! resident, but nothing observed links them to a player or a screen slot, and that held whether
//! the local player was host or client. There is no per-player response record for anyone but the
//! local player, pointers to the four reward strings never cluster, and the display names sit far
//! apart with no ordered buffer.
//!
//! Reading the screen sidesteps attribution entirely, because the cards are already in screen
//! order. It is not general OCR either: EE.log names the squad's relics before the screen renders,
//! so each card only has to be matched to the nearest of roughly two dozen known rewards. A
//! garbled read still lands on the right item, which is what makes this trustworthy enough to be
//! published rather than guessed at. Only a near-exact read may name a reward outside that pool,
//! which is how a card from a relic with no known rewards still gets named.

#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::{
    path::{Path, PathBuf},
    process::Command,
};

use image::{DynamicImage, GenericImageView, GrayImage};

use warframe_acquisition::RewardCatalogEntry;

use crate::{
    overlay_window::WindowRect,
    reward_source::{CardCandidates, VisualRewardSource},
};

static LATEST_MATCHED_RECT: std::sync::Mutex<Option<WindowRect>> = std::sync::Mutex::new(None);

pub(crate) fn latest_matched_rect() -> Option<WindowRect> {
    *LATEST_MATCHED_RECT
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn set_matched_rect(snapshot: &std::sync::Mutex<Option<WindowRect>>, rect: WindowRect) {
    *snapshot
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(rect);
}

fn clear_matched_rect(snapshot: &std::sync::Mutex<Option<WindowRect>>) {
    *snapshot
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = None;
}

pub fn clear_latest_matched_rect() {
    clear_matched_rect(&LATEST_MATCHED_RECT);
}

/// Card geometry, calibrated from a labelled 1920x1080 reward screen: four cards on a 242px pitch
/// from x=478, i.e. a block centred on x=960.
///
/// These are fractions of window *height*, offset from the horizontal centre, not fractions of
/// width. Warframe scales its HUD with height and centres it horizontally, so a card's distance
/// from the centre is a fixed multiple of the window height at every aspect ratio. Fractions of
/// width only look right because they agree with these at 16:9, and disagree everywhere else.
const CARD_PITCH: f32 = 242.0 / 1080.0;
const CARD_WIDTH: f32 = 240.0 / 1080.0;
/// Centre of the card block, as a signed fraction of height from the window's horizontal centre.
/// The 1920x1080 block spans x=478 to x=1444, whose centre is x=961, one pixel right of the
/// screen centre, which is measurement noise, not an offset. Keeping the measured value rather
/// than rounding it to zero is what makes the 1920x1080 calibration reproduce exactly.
const BLOCK_CENTRE: f32 = (478.0 + (242.0 * 3.0 + 240.0) / 2.0 - 960.0) / 1080.0;

/// The four-card block, for anything that needs to sit against the cards rather than read them.
///
/// The overlay used to invent its own rectangle (75% of the screen wide, 56% of the way down)
/// while this module had the cards measured to the pixel. Two independent guesses at one rectangle
/// is why the overlay was half again as wide as the cards and about 75px below them. There is one
/// definition now, and it is this one, because this is the one that is calibrated.
///
/// `BOTTOM` is the underside of the player-name row, measured at y=525 on the 2026-07-27 host
/// screen, with a few pixels of clearance. Vertical fractions were always fractions of height, so
/// this one needed no correction.
pub const CARD_BLOCK_BOTTOM: f32 = 530.0 / 1080.0;

/// A full squad, and the layout the fractions above are calibrated against.
pub const MAX_CARDS: usize = 4;

/// Left edge of the card block for a squad of `cards`, in pixels from the window's left edge.
///
/// Warframe centres the block on however many cards it has, so dropping a card pulls both edges in
/// by half a pitch. That is not a detail: on a three-card screen every card sits 121px right of
/// where a four-card reader looks, which is enough for slot 0's crop to straddle the gutter and cut
/// the first title in half. Centring the block is the same statement, and it is the one that keeps
/// holding when the aspect ratio changes.
pub fn card_block_left(cards: usize, width: u32, height: u32) -> f32 {
    width as f32 / 2.0 + BLOCK_CENTRE * height as f32 - card_block_width(cards, height) / 2.0
}

/// Width of the card block for a squad of `cards`, in pixels.
pub fn card_block_width(cards: usize, height: u32) -> f32 {
    (CARD_PITCH * cards.saturating_sub(1) as f32 + CARD_WIDTH) * height as f32
}

/// The title band, measured against three captured reward screens on 2026-07-27.
///
/// This box was y=418 high 76, which was wrong at both edges. The top clipped the ascenders off
/// the first line of a two-line title, and clipped glyphs do not read as noise: they read as
/// confident wrong letters, so `Caliban Prime Chassis` came back as `Caliban Flime Gnassis`
/// (`C`->`G`, `h`->`n`) and the closed-set match had to absorb damage that was never in the pixels
/// on screen. The bottom reached past the title into the divider ornament below each card, which
/// tesseract read as a trailing `4` or `ty` on every single card, costing every read an edit.
///
/// y=408 clears the tallest ascender. The title's last line sits on the same rows whether or not
/// it wraps (y=436-453, descenders to 458), and the highlighted card's frame draws a full-width
/// bright line at y=460, directly under it. Height 58 took that line in: thresholded, it became a
/// rule under the title that Tesseract 5.5.5 merges into the letters, reading `2X Forma Blueprint`
/// with three letters wrong (0.81) and leaving a one-character difference between OCR builds
/// nowhere to go. Height 52 ends on y=459, after the last descender and before the frame, and
/// since both edges are rounded down the band stays above the frame at every height. It also
/// stays above the divider ornament further down. Thresholding cannot substitute for this:
/// clipped pixels are not on the screen to be recovered, and pixels that are not the title cannot
/// be told from it once they cross the cutoff.
const TITLE_TOP: f32 = 408.0 / 1080.0;
const TITLE_HEIGHT: f32 = 52.0 / 1080.0;

/// Below this, the read is treated as a failure rather than published as a guess.
const MATCH_FLOOR: f32 = 0.6;
/// Below this a read is still published, but its crop is kept for diagnosis. Every labelled card
/// reads exactly once the title is separated from the card art, so anything under 0.85 is an
/// anomaly worth having the pixels for. Kept in `reward-cards` while orbiter's developer option
/// says so (`reward_cards`), and in a debug build left in the temp folder otherwise.
const CROP_KEEP_BELOW: f32 = 0.85;

/// Distinguishes the crop files of concurrent readers.
///
/// Two readers are live at once whenever the log-triggered retry overlaps the poller, which is
/// exactly during the reward screen. Sharing one crop path means each deletes the other's file
/// mid-read, so the reads fail precisely when they are needed. Only the crop still touches the
/// disk, since it is what tesseract is handed, because the capture itself now stays in memory.
static SCRATCH: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn scratch_file(kind: &str, extension: &str) -> PathBuf {
    let ticket = SCRATCH.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    std::env::temp_dir().join(format!(
        "tennoscope-{kind}-{}-{ticket}.{extension}",
        std::process::id()
    ))
}

/// The screen reader holds one capture object across its reads. The object itself is cheap; keeping
/// it here preserves per-source geometry-change suppression while each read still locates the
/// Warframe window and its current monitor again.
pub struct ScreenRewardSource {
    capture: crate::reward_capture::GameCapture,
    screen: SameScreen,
}

impl Default for ScreenRewardSource {
    fn default() -> Self {
        Self::new()
    }
}

impl ScreenRewardSource {
    pub fn new() -> Self {
        Self {
            capture: crate::reward_capture::GameCapture::new(),
            screen: SameScreen::default(),
        }
    }
}

impl VisualRewardSource for ScreenRewardSource {
    fn choices(
        &mut self,
        candidates: CardCandidates<'_>,
    ) -> Result<Vec<(String, f32)>, &'static str> {
        let frames = self.capture.capture_candidates()?;
        // Once per poll, not per frame: with a frame per monitor, the first monitor would take
        // the learning slot every time and the one with the game would never learn its colour.
        let learn = learn_due();
        let screen = &mut self.screen;
        read_capture_candidates(&frames, &LATEST_MATCHED_RECT, |frame| {
            screen.read(frame, candidates, learn)
        })
    }
}

/// The cards a reader last read, so that while they stay up the same screen is told from a new one.
///
/// The screen is polled every 400ms once its cards are read, and two failed polls in a row count
/// as it closing: the overlay goes and that screen is not shown again. A full read can fail on a
/// screen still up, as the background moves beside a two-card block, so a poll whose full read
/// fails looks for the cards already read, at the layout they were read at and with the grades
/// that read them. The same names in the same slots are the same screen, and that reads as it
/// did. A screen that has closed fails both reads, as it failed before. The full read still comes
/// first, so whatever it reads (other cards in their place, or all four cards of a screen whose
/// first read found only its middle two) is read as it would be without this.
///
/// A reader lives for one reward screen: the recognition worker drops it when the screen is
/// gone, when the log closes it and while the game is not running, so nothing is carried from
/// one screen to the next.
#[derive(Default)]
struct SameScreen {
    cards: Option<Vec<String>>,
}

impl SameScreen {
    fn read(
        &mut self,
        image: &DynamicImage,
        candidates: CardCandidates<'_>,
        learn: bool,
    ) -> Result<Vec<(String, f32)>, &'static str> {
        match read_cards_learning(image, candidates, learn) {
            Ok(read) => {
                self.cards = Some(read.iter().map(|(name, _)| name.clone()).collect());
                Ok(read)
            }
            Err(reason) => self
                .cards
                .as_deref()
                .and_then(|cards| read_same_cards(image, candidates, cards))
                .ok_or(reason),
        }
    }
}

/// `cards` read again at their own layout, or `None` when that layout no longer reads them all.
fn read_same_cards(
    image: &DynamicImage,
    candidates: CardCandidates<'_>,
    cards: &[String],
) -> Option<Vec<(String, f32)>> {
    let (width, height) = image.dimensions();
    let remembered = *LEARNED_TITLE_COLOUR
        .lock()
        .unwrap_or_else(|poison| poison.into_inner());
    std::iter::once(Grade::Brightest)
        .chain(remembered.map(Grade::Near))
        .find_map(|grade| {
            read_cards_at(image, width, height, cards.len(), candidates, grade)
                .ok()
                .filter(|read| read.iter().map(|(name, _)| name).eq(cards))
        })
}

fn read_capture_candidates<T>(
    candidates: &[crate::reward_capture::CapturedFrame],
    matched_rect: &std::sync::Mutex<Option<WindowRect>>,
    mut read: impl FnMut(&DynamicImage) -> Result<T, &'static str>,
) -> Result<T, &'static str> {
    let mut last_reason = "no Warframe window found";
    for candidate in candidates {
        match read(&candidate.image) {
            Ok(value) => {
                set_matched_rect(matched_rect, candidate.rect);
                return Ok(value);
            }
            Err(reason) => last_reason = reason,
        }
    }
    Err(last_reason)
}

/// Read the card titles out of a reward-screen image and match each with [`best_card_match`].
///
/// Returns each card with the score it matched at. The score is published as the card's
/// confidence, and it is what makes the crop geometry testable: a box that clips the title still
/// lands on the right reward through the closed-set match, so a name-only assertion passes
/// against a misaligned crop and proves nothing.
///
/// How many cards there are is not knowable ahead of time. It is the squad size, and EE.log only
/// says so after the screen has already come and gone, so the layouts are simply tried. Each
/// wrong one costs a single crop, because the read stops at the first card that will not match.
///
/// Widest first, and that ordering is load-bearing: a two-card block sits exactly over a four-card
/// block's middle two cards, so a four-card screen reads perfectly clean as "two cards" and would
/// quietly lose half the rewards if two were tried first. A solo run is not tried at all: one card
/// sits where a three-card screen's middle card sits, and a single reward is not a choice worth
/// advising on anyway.
///
/// Split out from the capture so it can be exercised against a real labelled screen instead of
/// only against a live game.
pub fn read_cards(
    image: &Path,
    candidates: CardCandidates<'_>,
) -> Result<Vec<(String, f32)>, &'static str> {
    let frame = image::open(image).map_err(|_| "capture could not be decoded")?;
    read_cards_in(&frame, candidates)
}

/// The same read against an already-decoded frame, which is what the live path has. Screen
/// capture stays in memory.
pub fn read_cards_in(
    image: &DynamicImage,
    candidates: CardCandidates<'_>,
) -> Result<Vec<(String, f32)>, &'static str> {
    read_cards_learning(image, candidates, true)
}

/// Whether the live poll may search for the title colour now. The search costs several OCR
/// passes, and every poll before the cards are painted fails into it: on a slow machine that kept
/// the poll that would find the cards waiting until the screen had closed. So it runs at most once
/// every [`LEARN_EVERY`]; the remembered colour, a single guess, is still tried on every poll.
fn learn_due() -> bool {
    let mut last = LAST_LEARN
        .lock()
        .unwrap_or_else(|poison| poison.into_inner());
    let due = last.is_none_or(|at| at.elapsed() >= LEARN_EVERY);
    if due {
        *last = Some(std::time::Instant::now());
    }
    due
}

/// [`read_cards_in`], searching for the title colour only when `learn` says so.
fn read_cards_learning(
    image: &DynamicImage,
    candidates: CardCandidates<'_>,
    learn: bool,
) -> Result<Vec<(String, f32)>, &'static str> {
    if candidates.pool.is_empty() && candidates.catalog.is_empty() {
        return Err("no reward candidates");
    }
    let first = read_cards_graded(image, candidates, Grade::Brightest);
    if first.is_ok() {
        return first;
    }
    // Bright titles cover every built-in theme. A custom theme can colour them dim, which the
    // brightest-channel grade cannot separate from the art, so the title colour is learned from the
    // screen instead: every card's title is the same colour while the art behind each differs, so
    // the colour all the title strips share is the text (or the card panel, which then simply fails
    // to read). Each guess is still checked against the pool like any read, so a wrong one fails
    // rather than naming cards. Only after a failed read, so a default theme pays nothing, and the
    // colour that worked is tried first next time, so a dim theme pays the search once.
    let remembered = *LEARNED_TITLE_COLOUR
        .lock()
        .unwrap_or_else(|poison| poison.into_inner());
    let learned = if learn {
        title_colours(image)
    } else {
        Vec::new()
    };
    for key in remembered
        .into_iter()
        .chain(learned.into_iter().filter(|key| Some(*key) != remembered))
    {
        if let Ok(read) = read_cards_graded(image, candidates, Grade::Near(key)) {
            if Some(key) != remembered {
                log::info!("reward: card titles read by their colour {key:?}");
                *LEARNED_TITLE_COLOUR
                    .lock()
                    .unwrap_or_else(|poison| poison.into_inner()) = Some(key);
            }
            return Ok(read);
        }
    }
    first
}

/// The title colour a dim UI theme was last read by, tried first on the next screen.
static LEARNED_TITLE_COLOUR: std::sync::Mutex<Option<[u8; 3]>> = std::sync::Mutex::new(None);

/// When the title colour was last searched for, and how often it may be.
static LAST_LEARN: std::sync::Mutex<Option<std::time::Instant>> = std::sync::Mutex::new(None);
const LEARN_EVERY: std::time::Duration = std::time::Duration::from_secs(3);

/// How many shared colours [`title_colours`] offers: the text and the card panel are the usual two.
const TITLE_COLOUR_GUESSES: usize = 3;

/// The colours the four title strips have in common, most widely shared first.
///
/// Each strip's pixels are binned coarsely (8 levels a channel) so anti-aliasing and capture noise
/// land in the text's bin. A bin counts for a strip when it covers at least 2% of it; the bins
/// present in the most strips win, the larger ones first, and each is offered as the mean colour
/// of its pixels. On a two- or three-card screen the outer strips are background, so a colour in
/// only two strips still counts.
pub fn title_colours(image: &DynamicImage) -> Vec<[u8; 3]> {
    let (width, height) = image.dimensions();
    let left = card_block_left(MAX_CARDS, width, height);
    let (crop_w, crop_h) = (
        (CARD_WIDTH * height as f32) as u32,
        (TITLE_HEIGHT * height as f32) as u32,
    );
    let top = (TITLE_TOP * height as f32) as u32;
    // Per bin: strips it covers, total pixels and the colour sums for its mean.
    let mut bins = vec![(0_u32, 0_u64, [0_u64; 3]); 512];
    for slot in 0..MAX_CARDS {
        let x = (left + CARD_PITCH * slot as f32 * height as f32) as u32;
        if x + crop_w > width || top + crop_h > height {
            continue;
        }
        let mut counts = vec![(0_u64, [0_u64; 3]); 512];
        for pixel in image.view(x, top, crop_w, crop_h).to_image().pixels() {
            let [r, g, b] = [pixel[0], pixel[1], pixel[2]];
            let bin = ((r >> 5) as usize) << 6 | ((g >> 5) as usize) << 3 | (b >> 5) as usize;
            counts[bin].0 += 1;
            for (sum, value) in counts[bin].1.iter_mut().zip([r, g, b]) {
                *sum += value as u64;
            }
        }
        let floor = (crop_w * crop_h) as u64 / 50;
        for (bin, (count, sums)) in counts.into_iter().enumerate() {
            if count >= floor {
                bins[bin].0 += 1;
                bins[bin].1 += count;
                for (total, sum) in bins[bin].2.iter_mut().zip(sums) {
                    *total += sum;
                }
            }
        }
    }
    let mut shared = bins
        .into_iter()
        .filter(|(strips, _, _)| *strips >= 2)
        .collect::<Vec<_>>();
    shared.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.cmp(&a.1)));
    shared
        .into_iter()
        .take(TITLE_COLOUR_GUESSES)
        .map(|(_, count, sums)| sums.map(|sum| (sum / count) as u8))
        .collect()
}

/// How a title pixel is graded before the threshold.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Grade {
    /// By its brightest channel: any bright title, whatever its hue.
    Brightest,
    /// By how close it is to a known title colour: a dim or dark one too.
    Near([u8; 3]),
}

impl Grade {
    fn of(self, red: u8, green: u8, blue: u8) -> u8 {
        match self {
            Self::Brightest => title_brightness(red, green, blue),
            Self::Near(key) => title_closeness([red, green, blue], key),
        }
    }
}

/// How close a pixel is to the title colour, as a brightness: the colour itself is white, and
/// anything a quarter of the way across the colour cube or further is black.
pub fn title_closeness(pixel: [u8; 3], key: [u8; 3]) -> u8 {
    let distance = pixel
        .iter()
        .zip(key)
        .map(|(a, b)| (*a as f32 - b as f32).powi(2))
        .sum::<f32>()
        .sqrt();
    (255.0 - distance * 2.0).clamp(0.0, 255.0) as u8
}

/// [`read_cards_in`] with one grade: the layouts, widest first.
fn read_cards_graded(
    image: &DynamicImage,
    candidates: CardCandidates<'_>,
    grade: Grade,
) -> Result<Vec<(String, f32)>, &'static str> {
    let (width, height) = image.dimensions();
    // Up to three layouts per poll rather than one, so a poll off the reward screen costs
    // three crops instead of one, about 200ms every two seconds. Narrow it by asking the log for
    // the squad size if that ever shows up in a profile.
    let widest = read_cards_at(image, width, height, MAX_CARDS, candidates, grade);
    if widest.is_ok() {
        return widest.map_err(|(_, reason)| reason);
    }
    // Ordering alone does not settle the four-against-two ambiguity, because it is the same pixels
    // either way: "two cards" and "four cards whose outer two would not match" are indistinguishable
    // at the two positions they share. The four-card layout's outer slots are the tiebreak, both of
    // them. Blank means no card title out there and the block really is narrower; a title means a
    // wider screen with a pool gap, and publishing its middle two as the whole screen would be a
    // confident half-answer. That case fails closed, exactly as it did before there was anything
    // to guess.
    //
    // Blank is judged by whether a read looks like a title, not by whether it is empty: a two-card
    // screen's outer slots show the moving background, and a bright speck there reads as a
    // character or two (`"@D‘"`, `"Y il"`). Taking that for a title is what kept squads of two
    // from being read, on some polls and not on others as the background moved. Both outer slots
    // must look blank, so that one title read as nothing (a blue UI theme once did that to a
    // silver card) cannot let a four-card screen through on its first slot alone.
    let outside_the_block_is_empty = matches!(&widest, Err((0, BLANK_CARD)));
    for cards in (2..MAX_CARDS).rev() {
        // Dropping one card shifts the block half a pitch, so a layout two cards narrower is shifted
        // a whole pitch and its slots land exactly on the widest layout's. Those are the ambiguous
        // ones, and only those need the tiebreak.
        let shares_slots_with_the_widest = (MAX_CARDS - cards).is_multiple_of(2);
        if shares_slots_with_the_widest && !outside_the_block_is_empty {
            break;
        }
        if let Ok(read) = read_cards_at(image, width, height, cards, candidates, grade) {
            // The far outer slot is read only once the narrower layout has read, so a poll off the
            // reward screen still costs one crop per layout. Under a learned title colour both
            // outer slots are read by brightness as well: a colour that separates the middle two
            // titles can still miss a bright one beside them, and a title in either grade is one.
            let mut outer = vec![(MAX_CARDS - 1, grade)];
            if grade != Grade::Brightest {
                outer.extend([(0, Grade::Brightest), (MAX_CARDS - 1, Grade::Brightest)]);
            }
            let blank = |(slot, grade): (usize, Grade)| {
                matches!(
                    read_slot(image, width, height, MAX_CARDS, slot, candidates, grade),
                    Err((_, BLANK_CARD))
                )
            };
            if shares_slots_with_the_widest && !outer.into_iter().all(blank) {
                break;
            }
            return Ok(read);
        }
    }
    widest.map_err(|(_, reason)| reason)
}

const BLANK_CARD: &str = "a reward card read as blank";

/// The shortest word that makes a read a card title. Most relic reward names have a word this long
/// (`Prime`, `Forma`, `Blueprint`), and a title read with a few letters wrong still keeps one. A
/// speck or streak of the background reads as one to three characters at a time: over the
/// two-card screens in `tests/reward_ocr.rs` the longest was three (`"oSS"`, `"ity"`). Seven
/// Requiem rewards in `demo/dev-bundle.json` have no such word (Fass, Jahu, Khra, Lohk, Ris,
/// Vome, Xata). Such a name still counts as a title whenever it matches, and reads as blank only
/// when its read does not match.
const TITLE_WORD: usize = 5;

/// Whether a read holds a word long enough to be a card title.
fn reads_as_a_title(text: &str) -> bool {
    text.split(|character: char| !character.is_ascii_alphanumeric())
        .any(|word| word.len() >= TITLE_WORD)
}

/// Reads the `cards` title slots of one layout, stopping at the first that will not match. The
/// failing slot comes back with the reason because `read_cards` needs to know whether the *first*
/// slot was the one that failed, which is what tells a misplaced block apart from a pool gap.
fn read_cards_at(
    image: &DynamicImage,
    width: u32,
    height: u32,
    cards: usize,
    candidates: CardCandidates<'_>,
    grade: Grade,
) -> Result<Vec<(String, f32)>, (usize, &'static str)> {
    let read_slot = |slot: usize| read_slot(image, width, height, cards, slot, candidates, grade);
    // The first card alone, so a wrong layout or a screen that is not painted yet still costs a
    // single tesseract run. Once it matches, the layout is right and the rest are read side by
    // side: one spawn per card in a row cost a second or more on Windows, long enough for the
    // overlay to land after the player had already picked.
    let first = read_slot(0)?;
    let rest = std::thread::scope(|scope| {
        let reads = (1..cards)
            .map(|slot| scope.spawn(move || read_slot(slot)))
            .collect::<Vec<_>>();
        reads
            .into_iter()
            .zip(1..)
            .map(|(read, slot)| {
                read.join()
                    .unwrap_or(Err((slot, "reward card read panicked")))
            })
            .collect::<Vec<_>>()
    });
    let mut read = Vec::with_capacity(cards);
    read.push(first);
    // In slot order, so the error reported is the leftmost card's, as when they were read in turn.
    for card in rest {
        read.push(card?);
    }
    Ok(read)
}

/// Reads title slot `slot` of the `cards`-card layout and matches it.
fn read_slot(
    image: &DynamicImage,
    width: u32,
    height: u32,
    cards: usize,
    slot: usize,
    candidates: CardCandidates<'_>,
    grade: Grade,
) -> Result<(String, f32), (usize, &'static str)> {
    let left = card_block_left(cards, width, height);
    let (text, crop) = read_region(
        image,
        (left + CARD_PITCH * slot as f32 * height as f32) as u32,
        (TITLE_TOP * height as f32) as u32,
        (CARD_WIDTH * height as f32) as u32,
        (TITLE_HEIGHT * height as f32) as u32,
        grade,
    )
    .map_err(|reason| (slot, reason))?;
    let matched = best_card_match(&text, candidates);
    // Without the raw text a failed read is unattributable: reading the wrong place, reading a
    // screen that is not the reward screen, and reading a card whose name is not in the pool
    // all surface as the same error. The text alone is not enough either: a misplaced crop
    // yields clean-looking wrong words rather than obvious garbage, which is how the title box
    // stayed 10px too low for five live runs. Keep the pixels behind a poor read.
    let kept = settle_crop(
        &crop,
        &crate::reward_cards::CardRead {
            text: &text,
            matched: matched.as_ref().map(|(name, score)| (name.as_str(), *score)),
            cards,
            slot,
            screen: (width, height),
        },
        crate::reward_cards::keep_if_on,
        cfg!(debug_assertions),
    );
    log::debug!(
        "[DEBUG-card] cards={cards} slot={slot} raw={text:?} match={matched:?} crop={}",
        kept.map_or_else(|| "-".to_owned(), |path| crate::reward_cards::shown(&path))
    );
    if let Some(card) = matched.filter(|(_, score)| *score >= MATCH_FLOOR) {
        return Ok(card);
    }
    // Blank means no title, not no match: with an empty pool an unmatched card has no match
    // either, and taking it for blank would let `read_cards_in` read a four-card screen's
    // middle two as a whole two-card screen.
    if !reads_as_a_title(&text) {
        return Err((slot, BLANK_CARD));
    }
    Err((slot, "reward card text did not match the relic pool"))
}

/// What becomes of a read's crop: a poor read (no match, or a score under [`CROP_KEEP_BELOW`])
/// whose text looks like a title is handed to `keep`, orbiter's developer option; a poor read it
/// did not keep stays in the temp folder when `debug_keep` (a debug build) says so; every other
/// crop is removed. A blank read (the background, or a slot outside the block) is never handed
/// to `keep`: it holds no title to look at, only whatever the game showed there. Returns where
/// the crop is kept, if anywhere.
fn settle_crop(
    crop: &Path,
    read: &crate::reward_cards::CardRead<'_>,
    keep: impl FnOnce(&Path, &crate::reward_cards::CardRead<'_>) -> Option<PathBuf>,
    debug_keep: bool,
) -> Option<PathBuf> {
    let poor = read
        .matched
        .is_none_or(|(_, score)| score < CROP_KEEP_BELOW);
    if poor
        && reads_as_a_title(read.text)
        && let Some(kept) = keep(crop, read)
    {
        return Some(kept);
    }
    if poor && debug_keep {
        return Some(crop.to_owned());
    }
    let _ = std::fs::remove_file(crop);
    None
}

/// Crop one region and OCR it. Returns the text and the crop, which the caller deletes. It is
/// kept only when the read was poor enough to be worth looking at.
///
/// The card title is near-white (or, under a coloured UI theme, bright coloured) text laid over arbitrary card art, and handing tesseract that
/// greyscale crop directly makes it read the art: a dark helmet behind a word garbles it, and card
/// borders at the edge of the crop come back as leading `|`, `Fr` or `pA UY`. Isolating the text
/// from the art is what fixes both, and it is a two-step job. `-normalize` first, so the cutoff is
/// relative to the crop's own brightness rather than an absolute grey level. That is what makes
/// one constant work across card art, and it should also absorb another machine's gamma. Then
/// `-threshold` to drop everything dimmer than the text, and `-negate` because tesseract is trained
/// on dark-on-light.
///
/// 74% is the middle of a plateau, not a tuned peak, and the plateau was re-swept against this Rust
/// pipeline rather than inherited from the ImageMagick one it replaced. Over the eleven labelled
/// fixture cards: 66% and below garbles a card, 70% and 74% read every card exactly, 78% drops
/// `Caliban Prime Chassis Blueprint` to 0.96 and 82% drops `Bronco Prime Receiver` to 0.89. So the
/// usable band is 70-78% and 74% sits in it with room on both sides.
fn read_region(
    image: &DynamicImage,
    x: u32,
    y: u32,
    width: u32,
    height: u32,
    grade: Grade,
) -> Result<(String, PathBuf), &'static str> {
    let crop = scratch_file("reward-crop", "png");
    prepare_graded(image, x, y, width, height, grade)
        .save(&crop)
        .map_err(|_| "could not write the reward card crop")?;
    let text = ocr_crop(&crop)?;
    Ok((text, crop))
}

/// Crop, take each pixel's brightest channel, normalize, threshold, invert and upscale one card
/// title.
///
/// Split from the file handling so the pipeline can be driven from pixels in a test rather than
/// only through a temp file.
pub fn prepare_crop(source: &DynamicImage, x: u32, y: u32, width: u32, height: u32) -> GrayImage {
    prepare_graded(source, x, y, width, height, Grade::Brightest)
}

fn prepare_graded(
    source: &DynamicImage,
    x: u32,
    y: u32,
    width: u32,
    height: u32,
    grade: Grade,
) -> GrayImage {
    let cropped = source.view(x, y, width, height).to_image();
    let grey = cropped
        .pixels()
        .map(|pixel| grade.of(pixel[0], pixel[1], pixel[2]))
        .collect::<Vec<_>>();
    let prepared = threshold_inverted(&normalize_contrast(&grey));
    let prepared = GrayImage::from_raw(width, height, prepared)
        .unwrap_or_else(|| GrayImage::new(width, height));
    // 300%, matching what `magick -resize` did: tesseract read the title band at its own 58px
    // height poorly and at 174px exactly. ImageMagick's default filter is Mitchell, which `image`
    // does not offer, so the replacement was swept over the eleven labelled fixture cards rather
    // than guessed at: Nearest reads `Burston Prime Stock` at 0.89 and Triangle at 0.94, while
    // CatmullRom and Lanczos3 both read every card exactly bar the wrapped screen's known speck at
    // 0.954. Either of the last two would do; CatmullRom is the cheaper kernel.
    image::imageops::resize(
        &prepared,
        width * 3,
        height * 3,
        image::imageops::FilterType::CatmullRom,
    )
}

/// How bright a title pixel is, for the threshold: its brightest channel.
///
/// The title is near-white in the default UI theme, but other themes colour it, and a luma
/// weighting (blue counts 7%) turns a blue title darker than the card art behind it: under a blue
/// theme a silver weapon became the brightest thing in the crop, the stretch pinned to it and the
/// title fell below the cutoff, so the card read as blank. The brightest channel keeps a coloured
/// title as bright as it looks, and leaves near-white text, where all three channels agree, where
/// it was: every labelled fixture card reads exactly as it did with luma.
pub fn title_brightness(red: u8, green: u8, blue: u8) -> u8 {
    red.max(green).max(blue)
}

/// ImageMagick 7's `-colorspace gray`: a Rec.709 weighted sum of the *gamma-encoded* bytes.
///
/// `image`'s own `to_luma8` is Rec.601 and weights red at 76 rather than 54. On near-white text
/// over dark card art that difference is large enough to move pixels across the threshold, so the
/// weighting is spelled out here rather than taken from the crate.
pub fn luma(red: u8, green: u8, blue: u8) -> u8 {
    let value = 0.212_656 * red as f32 + 0.715_158 * green as f32 + 0.072_186 * blue as f32;
    value.round().clamp(0.0, 255.0) as u8
}

/// ImageMagick's `-normalize`, which is `-contrast-stretch 2%x1%` rather than a plain min-max
/// stretch.
///
/// The clipping is what makes one threshold constant work across card art: it discards the darkest
/// 2% and brightest 1% of the histogram before stretching, so a stray specular highlight cannot pin
/// the top of the range and leave the actual text sitting well below the cutoff.
pub fn normalize_contrast(grey: &[u8]) -> Vec<u8> {
    if grey.is_empty() {
        return Vec::new();
    }
    let mut histogram = [0_u32; 256];
    for value in grey {
        histogram[*value as usize] += 1;
    }
    let total = grey.len() as f64;
    let black_clip = (total * 0.02) as u32;
    let white_clip = (total * 0.01) as u32;

    let mut seen = 0;
    let low = histogram
        .iter()
        .position(|count| {
            seen += count;
            seen > black_clip
        })
        .unwrap_or(0) as u8;
    let mut seen = 0;
    let high = histogram
        .iter()
        .rposition(|count| {
            seen += count;
            seen > white_clip
        })
        .unwrap_or(255) as u8;

    // A flat crop (a capture taken a moment too early is entirely black) has no range to
    // stretch, and dividing by it would panic on exactly that frame.
    if high <= low {
        return grey.to_vec();
    }
    let span = (high - low) as f32;
    grey.iter()
        .map(|value| (((*value).clamp(low, high) - low) as f32 * 255.0 / span).round() as u8)
        .collect()
}

/// `-threshold 74% -negate` in one pass: keep what is brighter than the cutoff, then invert,
/// because tesseract is trained on dark-on-light.
pub fn threshold_inverted(grey: &[u8]) -> Vec<u8> {
    // ImageMagick compares strictly against the scaled cutoff: at 74% of 255 that is 188.7, so 188
    // is background and 189 is text.
    let cutoff = 0.74 * 255.0;
    grey.iter()
        .map(|value| if (*value as f32) > cutoff { 0 } else { 255 })
        .collect()
}

/// The bundled Tesseract's file name, which is the whole of the platform difference.
pub const TESSERACT_EXECUTABLE: &str = if cfg!(windows) {
    "tesseract.exe"
} else {
    "tesseract"
};

/// Which Tesseract to run, given the app's resource directory.
///
/// Windows has no package manager to lean on and no player should have to install an OCR engine
/// before the overlay works, so the NSIS bundle ships one under `tesseract/` and this prefers it.
/// The fallback is not a nicety: a `cargo test` run has no resource directory at all, and every
/// Linux package still gets Tesseract from the distribution.
pub fn tesseract_program(resource_dir: &Path) -> PathBuf {
    let bundled = resource_dir.join("tesseract").join(TESSERACT_EXECUTABLE);
    if bundled.is_file() {
        return bundled;
    }
    PathBuf::from("tesseract")
}

/// Set once at startup from the resolved resource directory, because the OCR path is reached from
/// worker threads that have no `AppHandle` to ask.
static TESSERACT: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

/// Point the OCR path at the bundled engine. Called once from Tauri's `setup`; later calls lose,
/// which is what makes this safe to call from a test that only wants the default.
///
/// `resource_dir` must be the program's own resource folder: the executable at
/// `tesseract/<TESSERACT_EXECUTABLE>` under it, when it is a file, is what every later read runs;
/// otherwise `tesseract` is looked up on `PATH`.
pub fn use_bundled_tesseract(resource_dir: &Path) {
    let _ = TESSERACT.set(tesseract_program(resource_dir));
}

/// OCR a crop that `read_region` has already isolated to text.
///
/// `--psm 11`, sparse text, rather than the obvious `--psm 6`, one uniform block. The title band
/// reserves room above the title for a second line, and on a one-line title that room is empty,
/// so anything the game draws up there arrives as a speck floating above the words. `psm 6` has to
/// call one of them "the block", and when it picks the speck it does not merely add noise, it
/// returns the speck *instead of the title*: a real 2026-07-28 crop reading `Dual Zoren Prime
/// Handle` came back as `"| @\nn |\n|"`. Every poll failed that way until the speck went, which cost
/// about nine seconds of a fifteen-second screen.
///
/// `psm 11` does not have to choose, since it reads every text region it finds. Swept over the twelve
/// labelled crops from four captured screens plus that live one, `psm 11` and `psm 12` read all
/// twelve; `psm 3`, `4` and `6` miss the speck case entirely, `psm 7` mangles wrapped titles, and
/// `psm 13` clips leading letters. `11` over `12` only because `12` adds orientation detection this
/// does not need. What it costs is a little leading punctuation, which `normalise` drops before the
/// match ever sees it.
pub fn ocr_crop(image: &Path) -> Result<String, &'static str> {
    run_tesseract(image, "11", None)
}

fn run_tesseract(
    image: &Path,
    page_segmentation_mode: &str,
    whitelist: Option<&str>,
) -> Result<String, &'static str> {
    let program = TESSERACT
        .get()
        .cloned()
        .unwrap_or_else(|| "tesseract".into());
    let mut command = Command::new(&program);
    // A GUI parent otherwise opens a console for this console-subsystem child.
    // Reward polling can spawn three crops in quick succession (issue #12).
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    // One recognition thread per spawn: tesseract's own OpenMP pooling oversubscribes the
    // machine when several crops are read side by side.
    command.env("OMP_THREAD_LIMIT", "1");
    // The bundled engine's `eng.traineddata` sits beside it, not in the install prefix it was
    // compiled with, so it has to be told where to look. `--tessdata-dir` rather than the
    // `TESSDATA_PREFIX` environment variable because setting one of those is `unsafe` since the
    // 2024 edition, and this crate forbids that.
    if let Some(directory) = program.parent().filter(|path| !path.as_os_str().is_empty()) {
        command.args([
            std::ffi::OsStr::new("--tessdata-dir"),
            tessdata_dir_arg(directory).as_os_str(),
        ]);
    }
    command
        .arg(image)
        .args(["-", "--psm", page_segmentation_mode]);
    if let Some(whitelist) = whitelist {
        command.args(["-c", &format!("tessedit_char_whitelist={whitelist}")]);
    }
    let text = command.output().map_err(|_| "tesseract is not available")?;
    Ok(String::from_utf8_lossy(&text.stdout).into_owned())
}

/// The `--tessdata-dir` value Tesseract can actually open.
///
/// The installed app resolves its resource directory in verbatim `\\?\` form (issue #12),
/// but Tesseract joins this directory to `eng.traineddata` with a forward slash, which
/// verbatim paths reject, so the open fails even though the file shipped. Strip the
/// prefix; ordinary paths are untouched. String-level rather than `Prefix`-based so the
/// behaviour is testable on every platform: install paths are valid Unicode in practice.
fn tessdata_dir_arg(directory: &Path) -> PathBuf {
    let text = directory.as_os_str().to_string_lossy();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{rest}"));
    }
    if let Some(rest) = text.strip_prefix(r"\\?\") {
        return PathBuf::from(rest);
    }
    directory.to_path_buf()
}

/// Compare on alphanumerics only. That is what lets a read of "2 X Forma Blueprint W\:" land on
/// "2X Forma Blueprint" instead of drifting to a different reward.
fn normalise(text: &str) -> String {
    text.chars()
        .filter(char::is_ascii_alphanumeric)
        .flat_map(char::to_lowercase)
        .collect()
}

/// How near-exact a fragment of a read must be before it may name the whole card.
///
/// Scoring fragments is what lets a card be found under the specks Tesseract returns at
/// `--psm 11`, but it cannot be done at `MATCH_FLOOR`: `blueprint` is a suffix of most rewards
/// and alone scores 0.64 against `Forma Blueprint`, so a mis-crop that recovers one generic word
/// would resolve to a confident wrong reward. Measured: `WOH DIGeil / Blueprint`, this file's
/// own 2026-08-20 wrong-monitor read, scored 0.56 and was rejected before fragments were
/// scored, and 0.64 and accepted after. A fragment has to be a near-exact match to speak.
const PARTIAL_MATCH_FLOOR: f32 = 0.85;

/// How near-exact a read must be to name a reward from outside the squad's pool.
///
/// The pool is a couple of dozen rewards, so a garbled read still has one clear nearest name.
/// Outside it there are hundreds of near neighbours, every part of every Prime, so only a
/// near-exact read may name one.
const CATALOG_MATCH_FLOOR: f32 = 0.9;

/// The card's text split on blank lines, each group's own lines rejoined with a space.
///
/// Blank means whitespace-only rather than exactly `"\n\n"`: tesseract's stdout is passed through
/// `String::from_utf8_lossy` with no newline normalisation, so on Windows the separator is
/// `"\r\n\r\n"`, and a blank line that carries a stray space is common on a dark card. Splitting
/// on the literal `"\n\n"` left both shapes as a single group, which made this whole mechanism
/// silently inert exactly where it was most needed.
fn text_groups(text: &str) -> Vec<String> {
    let mut groups = Vec::new();
    let mut current: Vec<&str> = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() {
            if !current.is_empty() {
                groups.push(current.join(" "));
                current.clear();
            }
        } else {
            current.push(line);
        }
    }
    if !current.is_empty() {
        groups.push(current.join(" "));
    }
    groups.retain(|group| !normalise(group).is_empty());
    groups
}

/// The best match for a card among `candidates`.
///
/// Two thresholds, because the two kinds of read carry different weight. The whole text is what
/// the card actually said, so it is scored without a floor here; `read_cards_at` applies
/// `MATCH_FLOOR` to the returned score. The whole text resolves a wrapped name, where
/// `Dual Zoren Prime` and `Blueprint` each match nothing alone. A fragment is a guess about which
/// part of the read is the name, so it only counts here at `PARTIAL_MATCH_FLOOR`: that is what
/// recovers `Forma Blueprint` from under three specks of noise (0.64 -> 1.0) without letting a
/// lone `Blueprint` name a card it cannot identify.
///
/// Still a closed-set match: it returns the nearest of `candidates`, never "none of these", so the
/// floors are the only guard against a confident wrong answer. Which names a card may reach at
/// all is [`best_card_match`]'s call.
pub fn best_match(text: &str, candidates: &[RewardCatalogEntry]) -> Option<(String, f32)> {
    let whole = best_match_of(text, candidates);
    let groups = text_groups(text);
    let mut fragments = groups.clone();
    for start in 0..groups.len() {
        fragments.push(groups[start..].join(" "));
    }
    // Deduped on the normalised form, because `normalise` strips the separators that are the only
    // difference between a wrapped name and its rejoined groups. On raw text every such pair
    // scores twice. Seeding with the whole text drops the `start == 0` run, which normalises to
    // exactly it. That is to avoid a redundant pass over the pool, not to protect a floor: the
    // whole text is scored above without a local floor either way, and a duplicate of it can only
    // tie that score, never change the result whose score the caller checks against `MATCH_FLOOR`.
    let mut seen = vec![normalise(text)];
    let mut distinct = Vec::with_capacity(fragments.len());
    for fragment in fragments {
        let normalised = normalise(&fragment);
        if normalised.is_empty() || seen.contains(&normalised) {
            continue;
        }
        seen.push(normalised);
        distinct.push(fragment);
    }
    let best_fragment = distinct
        .iter()
        .filter_map(|fragment| best_match_of(fragment, candidates))
        .filter(|(_, score)| *score >= PARTIAL_MATCH_FLOOR)
        .max_by(|(_, left), (_, right)| left.total_cmp(right));
    match (whole, best_fragment) {
        (Some(whole), Some(fragment)) => Some(if fragment.1 > whole.1 {
            fragment
        } else {
            whole
        }),
        (whole, fragment) => whole.or(fragment),
    }
}

/// The best match for a card against the squad's pool, falling back to the reward catalogue.
///
/// A pool read at `PARTIAL_MATCH_FLOOR` or better stands untouched, so `Forma Blueprint` still
/// names the pool's `2X Forma Blueprint` rather than the catalogue's `Forma Blueprint`. Below that
/// the catalogue's answer counts only at `CATALOG_MATCH_FLOOR`, so it can name a card the pool is
/// missing but never redirect a fuzzy read. A relic WFCD lists with no rewards left `Baza Prime
/// Blueprint` out of a live pool, and its clean read was published as `Burston Prime Blueprint`.
///
/// The catalogue is scored on the card's whole text, never on a fragment of it. It lists a
/// Warframe part's component beside its blueprint, so a wrapped `Lavos Prime Chassis Blueprint`
/// whose second line read badly would otherwise be named `Lavos Prime Chassis` from its first.
/// A catalogue answer the pool also lists under the relic table's spelling takes that spelling:
/// a garbled `Forma Blueprint` read still names what the relic drops, `2X Forma Blueprint`.
pub fn best_card_match(text: &str, candidates: CardCandidates<'_>) -> Option<(String, f32)> {
    let pool = best_match(text, candidates.pool);
    if pool
        .as_ref()
        .is_some_and(|(_, score)| *score >= PARTIAL_MATCH_FLOOR)
    {
        return pool;
    }
    let catalog = best_match_of(text, candidates.catalog)
        .filter(|(_, score)| *score >= CATALOG_MATCH_FLOOR)
        .map(|(name, score)| {
            let spelling = candidates
                .pool
                .iter()
                .find(|entry| warframe_acquisition::reward_name_matches(&name, &entry.name))
                .map_or(name, |entry| entry.name.clone());
            (spelling, score)
        });
    match (pool, catalog) {
        (Some(pool), Some(catalog)) => Some(if catalog.1 > pool.1 { catalog } else { pool }),
        (pool, catalog) => pool.or(catalog),
    }
}

/// One read against `candidates`. This is the whole of what `best_match` used to be.
fn best_match_of(text: &str, candidates: &[RewardCatalogEntry]) -> Option<(String, f32)> {
    let read = normalise(text);
    if read.is_empty() {
        return None;
    }
    candidates
        .iter()
        .map(|candidate| {
            let known = normalise(&candidate.name);
            let distance = edit_distance(&read, &known);
            let longest = read.chars().count().max(known.chars().count()).max(1);
            let score = 1.0 - distance as f32 / longest as f32;
            (candidate.name.clone(), score)
        })
        .max_by(|(_, left), (_, right)| left.total_cmp(right))
}

fn edit_distance(left: &str, right: &str) -> usize {
    let right = right.chars().collect::<Vec<_>>();
    let mut previous = (0..=right.len()).collect::<Vec<_>>();
    let mut current = vec![0; right.len() + 1];
    for (row, left_char) in left.chars().enumerate() {
        current[0] = row + 1;
        for (column, right_char) in right.iter().enumerate() {
            let substitution = previous[column] + usize::from(left_char != *right_char);
            current[column + 1] = substitution
                .min(previous[column + 1] + 1)
                .min(current[column] + 1);
        }
        std::mem::swap(&mut previous, &mut current);
    }
    previous[right.len()]
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use crate::overlay_window::WindowRect;
    use crate::reward_capture::{CapturedFrame, FrameBackend, RectOrigin};

    use super::{clear_matched_rect, read_capture_candidates};

    mod crops {
        use std::path::{Path, PathBuf};
        use std::time::SystemTime;

        use super::super::settle_crop;
        use crate::reward_cards::{CardRead, FOLDER, Keeper};

        fn setup(name: &str) -> (PathBuf, PathBuf) {
            let dir = std::env::temp_dir().join(format!(
                "tennoscope-settle-crop-{name}-{}",
                std::process::id()
            ));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            let crop = dir.join("crop.png");
            image::GrayImage::from_pixel(60, 10, image::Luma([255]))
                .save(&crop)
                .unwrap();
            (dir, crop)
        }

        fn read<'a>(text: &'a str, matched: Option<(&'a str, f32)>) -> CardRead<'a> {
            CardRead {
                text,
                matched,
                cards: 3,
                slot: 1,
                screen: (2560, 1440),
            }
        }

        /// The developer option turned on, keeping into `folder`.
        fn on(folder: &Path) -> impl FnOnce(&Path, &CardRead<'_>) -> Option<PathBuf> {
            let folder = folder.to_owned();
            move |crop, read| Keeper::default().keep(&folder, crop, read, SystemTime::now())
        }

        #[test]
        fn switch_off_a_poor_reads_crop_is_removed() {
            let (dir, crop) = setup("off");
            let kept = settle_crop(&crop, &read("Forma Blueprnt", Some(("Forma Blueprint", 0.7))), |_, _| None, false);
            assert!(kept.is_none());
            assert!(!crop.exists());
            std::fs::remove_dir_all(&dir).unwrap();
        }

        #[test]
        fn switch_on_a_poor_read_is_kept_with_its_text_file() {
            let (dir, crop) = setup("on");
            let folder = dir.join(FOLDER);
            let kept = settle_crop(&crop, &read("Wukong Prlme Chassls", None), on(&folder), false)
                .expect("kept");
            assert!(kept.starts_with(&folder) && kept.exists());
            assert!(!crop.exists());
            let text = std::fs::read_to_string(kept.with_extension("txt")).unwrap();
            assert!(text.contains("raw: \"Wukong Prlme Chassls\"\nmatch: none\nscore: none\ncards: 3\nslot: 1\nscreen: 2560x1440\n"), "{text}");
            std::fs::remove_dir_all(&dir).unwrap();
        }

        #[test]
        fn switch_on_a_good_read_is_not_kept() {
            let (dir, crop) = setup("good");
            let folder = dir.join(FOLDER);
            let kept = settle_crop(&crop, &read("Forma Blueprint", Some(("Forma Blueprint", 1.0))), on(&folder), false);
            assert!(kept.is_none());
            assert!(!crop.exists());
            assert!(!folder.exists());
            std::fs::remove_dir_all(&dir).unwrap();
        }

        #[test]
        fn switch_on_a_blank_read_is_not_kept() {
            let (dir, crop) = setup("blank");
            let folder = dir.join(FOLDER);
            let kept = settle_crop(&crop, &read("@D", None), on(&folder), false);
            assert!(kept.is_none());
            assert!(!crop.exists());
            assert!(!folder.exists());
            std::fs::remove_dir_all(&dir).unwrap();
        }

        #[test]
        fn a_debug_build_with_the_switch_off_leaves_a_poor_crop_where_it_is() {
            let (dir, crop) = setup("debug");
            let kept = settle_crop(&crop, &read("@D", None), |_, _| None, true);
            assert_eq!(kept.as_deref(), Some(crop.as_path()));
            assert!(crop.exists());
            std::fs::remove_dir_all(&dir).unwrap();
        }
    }

    /// A flat monitor capture, tagged so a frame can be traced back to the screen it came from.
    fn monitor(width: u32, height: u32, tag: u8) -> image::RgbaImage {
        image::RgbaImage::from_pixel(width, height, image::Rgba([tag, tag, tag, 255]))
    }

    fn candidate(x: i32, tag: u8) -> CapturedFrame {
        CapturedFrame {
            rect: WindowRect {
                x,
                y: 0,
                width: 1920,
                height: 1080,
            },
            image: image::DynamicImage::ImageRgba8(monitor(1, 1, tag)),
            rect_origin: RectOrigin::X11,
            frame_backend: FrameBackend::X11,
        }
    }

    /// Mutation caught: publishing before OCR or returning the first failure would leave the
    /// overlay on monitor A even though only monitor B contained the reward screen.
    #[test]
    fn failed_candidate_a_then_successful_b_publishes_b() {
        let matched = Mutex::new(None);
        let frames = [candidate(0, 10), candidate(1920, 20)];

        let result = read_capture_candidates(&frames, &matched, |image| {
            if image.to_rgba8().get_pixel(0, 0)[0] == 20 {
                Ok(vec!["Forma Blueprint".to_owned()])
            } else {
                Err("reward card text did not match the relic pool")
            }
        });

        assert_eq!(result, Ok(vec!["Forma Blueprint".to_owned()]));
        assert_eq!(*matched.lock().unwrap(), Some(frames[1].rect));
    }

    /// Mutation caught: writing each attempted rect would publish the final failed monitor even
    /// though no candidate had proven it contained Warframe's reward screen.
    #[test]
    fn all_failed_candidates_publish_nothing_and_keep_the_last_reason() {
        let matched = Mutex::new(None);
        let frames = [candidate(0, 10), candidate(1920, 20)];

        let result: Result<(), &'static str> =
            read_capture_candidates(&frames, &matched, |image| {
                if image.to_rgba8().get_pixel(0, 0)[0] == 10 {
                    Err("a reward card read as blank")
                } else {
                    Err("reward card text did not match the relic pool")
                }
            });

        assert_eq!(result, Err("reward card text did not match the relic pool"));
        assert_eq!(*matched.lock().unwrap(), None);
    }

    /// Mutation caught: `lock().ok()` would silently stop publishing forever after one panic
    /// poisoned the process-wide matched-rect snapshot.
    #[test]
    fn matched_rect_publication_recovers_a_poisoned_snapshot() {
        let matched = Mutex::new(None);
        let _ = std::panic::catch_unwind(|| {
            let _guard = matched.lock().unwrap();
            panic!("poison the local matched-rect snapshot");
        });
        let frame = candidate(1920, 20);

        let result = read_capture_candidates(std::slice::from_ref(&frame), &matched, |_| Ok(()));

        assert_eq!(result, Ok(()));
        assert_eq!(
            *matched
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner()),
            Some(frame.rect)
        );
    }

    /// Mutation caught: game-exit teardown hid the overlay but retained the previous session's
    /// monitor rectangle, so previews could be positioned against stale geometry.
    #[test]
    fn clearing_matched_rect_removes_the_previous_session() {
        let matched = Mutex::new(Some(candidate(1920, 20).rect));
        clear_matched_rect(&matched);
        assert_eq!(*matched.lock().unwrap(), None);
    }

    #[test]
    fn clearing_matched_rect_recovers_a_poisoned_snapshot() {
        let matched = Mutex::new(Some(candidate(1920, 20).rect));
        let _ = std::panic::catch_unwind(|| {
            let _guard = matched.lock().unwrap();
            panic!("poison the local matched-rect snapshot");
        });

        clear_matched_rect(&matched);

        assert_eq!(
            *matched
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner()),
            None
        );
    }

    fn pool_entry(name: &str) -> super::RewardCatalogEntry {
        super::RewardCatalogEntry {
            name: name.to_owned(),
            ducats: 0,
        }
    }

    fn card_names(cards: &[(String, f32)]) -> Vec<&str> {
        cards.iter().map(|(name, _)| name.as_str()).collect()
    }

    /// A squad of two made from the calibrated capture, as in `tests/reward_ocr.rs`: its first and
    /// last title strips at the two-card positions, its own background beside them. With
    /// `word_beside`, a stretch of title-like text (the word `Prime` from the last card) also stands
    /// where a four-card screen's last title would be: the one thing the reader rightly will not
    /// call a two-card screen, whatever else it reads.
    fn two_card_screen(word_beside: bool) -> image::DynamicImage {
        let fixture = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/reward-screen-1920x1080.png");
        let original = image::open(fixture).unwrap().to_rgb8();
        let mut screen = original.clone();
        for y in 400..470 {
            for dx in 0..244 {
                screen.put_pixel(718 + dx, y, *original.get_pixel(476 + dx, y));
                screen.put_pixel(960 + dx, y, *original.get_pixel(1202 + dx, y));
                screen.put_pixel(474 + dx, y, *original.get_pixel(dx, y));
                screen.put_pixel(1204 + dx, y, *original.get_pixel(1446 + dx, y));
            }
            if word_beside {
                for dx in 0..56 {
                    screen.put_pixel(1262 + dx, y, *original.get_pixel(1280 + dx, y));
                }
            }
        }
        image::DynamicImage::ImageRgb8(screen)
    }

    /// The reward screen is polled every 400ms while it is up, and in a squad of two the full read
    /// may fail on one poll and not the next as the background moves beside the cards. Two failed
    /// polls in a row used to count as the screen closing, which took the read back while the
    /// cards were still there and never showed it again. A screen already read is now looked for
    /// first where it was: the same cards at the same places are the same screen.
    #[test]
    fn a_screen_already_read_stays_read_while_its_cards_are_there() {
        let pool = [
            "Braton Prime Blueprint",
            "2X Forma Blueprint",
            "Burston Prime Stock",
            "Trumna Prime Blueprint",
        ]
        .map(pool_entry);
        let candidates = crate::reward_source::CardCandidates {
            pool: &pool,
            catalog: &[],
        };
        let mut screen = super::SameScreen::default();
        let first = screen
            .read(&two_card_screen(false), candidates, false)
            .expect("a two-card screen reads");
        assert_eq!(
            card_names(&first),
            ["Braton Prime Blueprint", "Trumna Prime Blueprint"]
        );

        // A poll on which the full read is refused, the cards still up.
        let busy = two_card_screen(true);
        assert!(
            super::read_cards_learning(&busy, candidates, false).is_err(),
            "this frame is meant to be one the full read refuses"
        );
        let still = screen
            .read(&busy, candidates, false)
            .expect("the cards already read are still there");
        assert_eq!(
            card_names(&still),
            ["Braton Prime Blueprint", "Trumna Prime Blueprint"]
        );

        // The screen gone: nothing reads, so the poll fails as it always did.
        let gone = image::DynamicImage::new_rgb8(1920, 1080);
        assert!(screen.read(&gone, candidates, false).is_err());

        // Other cards in their place are read as what they are.
        let fixture = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/reward-screen-1920x1080.png");
        let four = image::open(fixture).unwrap();
        let next = screen
            .read(&four, candidates, false)
            .expect("a four-card screen reads");
        assert_eq!(next.len(), 4);
    }

    /// The cards already read never stand in for a full read that succeeds: a screen first read as
    /// its middle two (its outer titles not painted yet, say) is read as all four once they are.
    #[test]
    fn a_screen_already_read_does_not_hide_the_cards_beside_it() {
        let pool = [
            "Braton Prime Blueprint",
            "2X Forma Blueprint",
            "Burston Prime Stock",
            "Trumna Prime Blueprint",
        ]
        .map(pool_entry);
        let candidates = crate::reward_source::CardCandidates {
            pool: &pool,
            catalog: &[],
        };
        let fixture = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/reward-screen-1920x1080.png");
        let four = image::open(fixture).unwrap();
        let original = four.to_rgb8();
        let mut middle = original.clone();
        for y in 400..470 {
            for dx in 0..244 {
                middle.put_pixel(474 + dx, y, *original.get_pixel(dx, y));
                middle.put_pixel(1204 + dx, y, *original.get_pixel(1446 + dx, y));
            }
        }
        let mut screen = super::SameScreen::default();
        let first = screen
            .read(&image::DynamicImage::ImageRgb8(middle), candidates, false)
            .expect("the middle two read as a screen of two");
        assert_eq!(
            card_names(&first),
            ["2X Forma Blueprint", "Burston Prime Stock"]
        );
        let all = screen
            .read(&four, candidates, false)
            .expect("the four-card screen reads");
        assert_eq!(all.len(), 4);
    }

    /// The 2026-08-22 report's own slot 1: Tesseract returns three noise fragments above the
    /// real name. Scoring the whole blob puts this at 0.636 against a 0.6 floor, so one more
    /// speck of noise would have discarded a correct read.
    #[test]
    fn a_card_read_with_noise_above_it_scores_on_its_own_line() {
        let pool = [
            pool_entry("Forma Blueprint"),
            pool_entry("Wisp Prime Neuroptics Blueprint"),
            pool_entry("Dual Zoren Prime Blueprint"),
        ];
        let (name, score) = super::best_match("&\n\nvr\n\ni STrTl\n\nForma Blueprint", &pool)
            .expect("a noisy read still resolves");
        assert_eq!(name, "Forma Blueprint");
        assert!(
            score > 0.9,
            "scored {score}: the noise is still being scored against the pool"
        );
    }

    /// The reason the whole-text candidate has to stay: the game wraps a long reward name onto
    /// two lines, and each line alone matches nothing.
    #[test]
    fn a_wrapped_reward_name_still_matches_across_its_lines() {
        let pool = [
            pool_entry("Dual Zoren Prime Blueprint"),
            pool_entry("Forma Blueprint"),
        ];
        let (name, score) = super::best_match("Dual Zoren Prime\n\nBlueprint", &pool)
            .expect("a wrapped name resolves");
        assert_eq!(name, "Dual Zoren Prime Blueprint");
        assert!(score > 0.99, "scored {score} on an exact wrapped read");
    }

    /// Scoring more candidates must not invent a match out of pure noise: the floor is the only
    /// thing standing between a garbled read and a confident wrong answer.
    #[test]
    fn pure_noise_still_scores_below_the_match_floor() {
        let pool = [
            pool_entry("Forma Blueprint"),
            pool_entry("Wisp Prime Neuroptics Blueprint"),
        ];
        for noise in ["&\n\nvr\n\ni STrTl", "xx\n\nzzz qq"] {
            let score = super::best_match(noise, &pool)
                .map(|(_, score)| score)
                .unwrap_or_default();
            assert!(
                score < super::MATCH_FLOOR,
                "{noise:?} scored {score}, at or above the {} floor",
                super::MATCH_FLOOR
            );
        }

        // Asserted as an absence rather than a low score: a score of 0.0 from `unwrap_or_default`
        // is below the floor whatever the implementation does, so it would pass vacuously.
        assert!(
            super::best_match("\n\n\n", &pool).is_none(),
            "a read with no alphanumerics has nothing to match and must be an absence"
        );
    }

    /// A mis-crop that recovers one generic word must not name a card. `Blueprint` is a suffix on
    /// most Warframe rewards, so alone it identifies nothing, yet it scores 0.64 against
    /// `Forma Blueprint`, over the 0.6 floor.
    ///
    /// `WOH DIGeil` is this file's own recorded read of the 2026-08-20 wrong-monitor capture. That
    /// bug surfaced as `reward card text did not match the relic pool`; scoring fragments at
    /// `MATCH_FLOOR` would have turned it into a confident wrong reward instead.
    #[test]
    fn a_mis_cropped_read_that_recovers_one_generic_word_is_rejected() {
        let pool = [
            pool_entry("Forma Blueprint"),
            pool_entry("Wisp Prime Neuroptics Blueprint"),
            pool_entry("Dual Zoren Prime Blueprint"),
        ];
        for mis_crop in ["WOH DIGeil\n\nBlueprint", "aaaa bbbb\n\ncccc\n\nBlueprint"] {
            let score = super::best_match(mis_crop, &pool)
                .map(|(_, score)| score)
                .unwrap_or_default();
            assert!(
                score < super::MATCH_FLOOR,
                "{mis_crop:?} scored {score}, at or above the {} floor: one generic word is \
                 naming a card it cannot identify",
                super::MATCH_FLOOR
            );
        }
    }

    /// `ocr_crop` hands back tesseract's stdout through `String::from_utf8_lossy` with no newline
    /// normalisation, and Windows is a supported capture path, so grouping that keys on the
    /// literal `"\n\n"` is inert on exactly the platform half of the users are on.
    #[test]
    fn noise_above_a_name_is_read_through_a_windows_line_ending() {
        let pool = [
            pool_entry("Forma Blueprint"),
            pool_entry("Wisp Prime Neuroptics Blueprint"),
        ];
        let (name, score) =
            super::best_match("&\r\n\r\nvr\r\n\r\ni STrTl\r\n\r\nForma Blueprint", &pool)
                .expect("a CRLF read still resolves");
        assert_eq!(name, "Forma Blueprint");
        assert!(score > 0.9, "scored {score} on a CRLF read");
    }

    /// A "blank" line off a dark card routinely carries a stray space, which is not an empty
    /// string. Treating blank as whitespace-only is what keeps the groups separated.
    #[test]
    fn a_blank_line_carrying_a_space_still_separates_groups() {
        let pool = [
            pool_entry("Forma Blueprint"),
            pool_entry("Wisp Prime Neuroptics Blueprint"),
        ];
        let (name, score) = super::best_match("&\n \nvr\n \ni STrTl\n \nForma Blueprint", &pool)
            .expect("a read whose blank lines carry spaces still resolves");
        assert_eq!(name, "Forma Blueprint");
        assert!(score > 0.9, "scored {score} on a space-separated read");
    }

    /// The case between the other two: noise above a name that is itself wrapped. Neither the
    /// whole text nor any single group matches here: only a trailing run of groups does, which
    /// is what makes that loop load-bearing rather than decoration.
    #[test]
    fn a_trailing_run_of_groups_recovers_a_wrapped_name_under_noise() {
        let pool = [
            pool_entry("Dual Zoren Prime Blueprint"),
            pool_entry("Forma Blueprint"),
            pool_entry("Wisp Prime Neuroptics Blueprint"),
        ];
        let (name, score) = super::best_match("vr\n\nDual Zoren Prime\n\nBlueprint", &pool)
            .expect("a wrapped name under noise resolves");
        assert_eq!(name, "Dual Zoren Prime Blueprint");
        // Asserted near-exact, not merely over the floor: the whole-text read already carries this
        // input to 0.92, because two chars of noise against a 25-char read is a small penalty. So
        // a `> 0.9` assertion passes with the trailing-run loop deleted and pins nothing. Only the
        // rejoined run `Dual Zoren Prime Blueprint` reaches 1.0.
        assert!(score > 0.99, "scored {score} on a wrapped name under noise");
    }

    /// Issue #12: the installed app resolves its resource directory in verbatim `\\?\` form,
    /// and Tesseract joins `--tessdata-dir` to the filename with `/`, which verbatim paths
    /// reject, so `eng.traineddata` fails to open even though it shipped. The directory
    /// handed to Tesseract must never carry the verbatim prefix.
    #[test]
    fn verbatim_tessdata_dir_is_unprefixed_for_tesseract() {
        assert_eq!(
            super::tessdata_dir_arg(std::path::Path::new(
                r"\\?\C:\Users\alice\AppData\Local\TennoScope\tesseract"
            )),
            std::path::PathBuf::from(r"C:\Users\alice\AppData\Local\TennoScope\tesseract"),
        );
        assert_eq!(
            super::tessdata_dir_arg(std::path::Path::new(r"\\?\UNC\server\share\tesseract")),
            std::path::PathBuf::from(r"\\server\share\tesseract"),
        );
        assert_eq!(
            super::tessdata_dir_arg(std::path::Path::new(r"C:\normal\tesseract")),
            std::path::PathBuf::from(r"C:\normal\tesseract"),
        );
        assert_eq!(
            super::tessdata_dir_arg(std::path::Path::new("/usr/share/tessdata")),
            std::path::PathBuf::from("/usr/share/tessdata"),
        );
    }
}
