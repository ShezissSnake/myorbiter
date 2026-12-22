#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct OverlayGeometry {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct WindowRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// Room for a wrapped reward name, the value row, a badge row and the set row at a slip's foot.
/// The window hangs below the game's reward cards, so its extra height never covers them.
const OVERLAY_HEIGHT: f32 = 180.0 / 1080.0;

/// Place the overlay directly under the game's reward cards.
///
/// The rectangle comes from `reward_ocr`'s calibrated card block rather than from proportions
/// invented here, so the overlay is exactly as wide as the cards and starts just below the
/// player-name row. It used to be 75% of the screen wide at 56% of the height, which on a 1080p
/// screen made it 1440px against the cards' 966 and put it ~75px too low, with columns that lined
/// up with nothing.
///
/// `cards` is how many the screen is showing, because the game centres the block on that count:
/// a three-player squad's cards sit half a pitch right of a four-player squad's. Same reason the
/// reader takes it, and the same source, so the strip and the crops can never disagree.
///
/// The block is measured against window *height* and centred horizontally, which is how Warframe
/// scales its HUD. At 16:9 that is indistinguishable from fractions of width, which is why this was
/// width-based for so long. At 16:10 (a Steam Deck's 1280x800) the two disagree by up to 36px
/// on a 178px card, enough to cut a title in half.
///
/// No clamp on the width: the point is to track the cards, and a clamp is what would break that.
pub fn reward_overlay_geometry(
    screen_width: u32,
    screen_height: u32,
    screen_x: i32,
    screen_y: i32,
    cards: usize,
) -> OverlayGeometry {
    let fraction = |value: f32, of: u32| f64::from(value) * f64::from(of);
    let width = f64::from(crate::reward_ocr::card_block_width(cards, screen_height)).round() as u32;
    let height = (f64::from(OVERLAY_HEIGHT) * f64::from(screen_height)).round() as u32;
    let x = screen_x
        + i32::try_from(
            f64::from(crate::reward_ocr::card_block_left(
                cards,
                screen_width,
                screen_height,
            ))
            .round() as i64,
        )
        .unwrap_or_default();
    let y = screen_y
        + i32::try_from(
            fraction(crate::reward_ocr::CARD_BLOCK_BOTTOM, screen_height).round() as i64,
        )
        .unwrap_or_default();
    OverlayGeometry {
        x,
        y,
        width,
        height,
    }
}

/// The game window's rectangle, all of it: what the riven panel is placed inside.
fn game_window_geometry(
    screen_width: u32,
    screen_height: u32,
    screen_x: i32,
    screen_y: i32,
) -> OverlayGeometry {
    OverlayGeometry {
        x: screen_x,
        y: screen_y,
        width: screen_width,
        height: screen_height,
    }
}

pub fn game_geometry_from_sources(
    game_rect: Option<WindowRect>,
    monitor_rect: Option<WindowRect>,
    require_game_rect: bool,
) -> Option<OverlayGeometry> {
    game_rect
        .map(|rect| game_window_geometry(rect.width, rect.height, rect.x, rect.y))
        .or_else(|| {
            (!require_game_rect).then(|| {
                monitor_rect
                    .map(|rect| game_window_geometry(rect.width, rect.height, rect.x, rect.y))
            })?
        })
}

/// The riven cycle panel's rectangle: centred near the top of the game, sized to its height
/// (Warframe scales its HUD with window height), clear of the cycle screen's own riven card.
pub fn riven_overlay_geometry(
    screen_width: u32,
    screen_height: u32,
    screen_x: i32,
    screen_y: i32,
) -> OverlayGeometry {
    let h = f64::from(screen_height);
    let width = ((h * 0.6).round() as u32).min(screen_width);
    let height = (h * 0.3).round() as u32;
    OverlayGeometry {
        x: screen_x + i32::try_from((screen_width - width) / 2).unwrap_or_default(),
        y: screen_y + (h * 0.04).round() as i32,
        width,
        height,
    }
}

/// What to tell the player when the game window could not be located.
///
/// On Windows an exclusive-fullscreen game owns the display outright: it is absent from the
/// window enumeration and no window style draws above it, so borderless is the fix.
///
/// On Linux the advice is the same but the reason is different. A native Wayland game is
/// invisible to X11 window enumeration no matter what mode it is in, so the capture path falls
/// back to casting the monitor, which only lines up with the cards when the game fills that
/// monitor. This used to return `None` on every non-Windows platform, so the one user who hit
/// it was told nothing at all.
pub const fn placement_notice(
    exact_window_found: bool,
    session: crate::reward_capture::SessionKind,
) -> Option<&'static str> {
    if exact_window_found {
        return None;
    }
    if cfg!(windows) {
        return Some(
            "Warframe window not found. Set Display Mode to Borderless in the game's options; \
             the overlay cannot draw over exclusive fullscreen.",
        );
    }
    match session {
        crate::reward_capture::SessionKind::Wayland => Some(
            "Warframe window not found. On Wayland the overlay reads the whole monitor, so set \
             Display Mode to Borderless (or Fullscreen) and keep the game on one screen.",
        ),
        crate::reward_capture::SessionKind::X11 => {
            Some("Warframe window not found. Set Display Mode to Borderless in the game's options.")
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum GameRectOrigin {
    X11,
    MatchedCapture,
}

pub fn warframe_window_rect_with_origin() -> Option<(WindowRect, GameRectOrigin)> {
    use crate::reward_capture::{GameRectSource, x11::X11Capture};
    preferred_game_rect(
        X11Capture::new().game_rect().ok(),
        crate::reward_ocr::latest_matched_rect(),
    )
}

fn preferred_game_rect(
    x11_rect: Option<WindowRect>,
    matched_rect: Option<WindowRect>,
) -> Option<(WindowRect, GameRectOrigin)> {
    x11_rect
        .map(|rect| (rect, GameRectOrigin::X11))
        .or_else(|| matched_rect.map(|rect| (rect, GameRectOrigin::MatchedCapture)))
}

/// The X11 geometry expressed in the units GTK's `move_` and `resize` take.
///
/// `geometry` is in physical pixels: it comes from the game's X11 rectangle. GTK positions and
/// sizes windows in logical pixels, so on a HiDPI session (Xft.dpi 192, GDK scale factor 2)
/// handing it the physical values put the strip twice as far from the origin and twice as
/// large: a 2880x1800 panel below a 4K monitor had the strip at y=6086 on a 3960-pixel-tall
/// screen, created and shown and entirely off it. A scale below 1 is treated as 1 so a
/// backend that reports nothing cannot zero the rect.
///
/// Only `show_over_game` calls it and that is Linux-only, so outside Linux it is compiled for
/// tests alone; otherwise the Windows build fails on dead code under `-D warnings`.
#[cfg(any(target_os = "linux", test))]
pub fn logical_for_gtk(geometry: OverlayGeometry, scale_factor: i32) -> OverlayGeometry {
    let scale = scale_factor.max(1);
    OverlayGeometry {
        x: geometry.x / scale,
        y: geometry.y / scale,
        width: geometry.width / u32::try_from(scale).unwrap_or(1),
        height: geometry.height / u32::try_from(scale).unwrap_or(1),
    }
}

#[cfg(test)]
mod tests {

    #[test]
    fn the_riven_panel_sits_centred_near_the_top_of_the_game() {
        let g = super::riven_overlay_geometry(1920, 1080, 0, 0);
        assert_eq!((g.width, g.height), (648, 324));
        assert_eq!(g.x, (1920 - 648) / 2);
        assert_eq!(g.y, 43);
        // A Steam Deck, offset on a second monitor.
        let d = super::riven_overlay_geometry(1280, 800, 1920, 0);
        assert_eq!((d.width, d.x), (480, 1920 + 400));
    }

    use super::{
        GameRectOrigin, OverlayGeometry, WindowRect, game_geometry_from_sources,
        game_window_geometry, logical_for_gtk, placement_notice, preferred_game_rect,
    };
    use crate::reward_capture::SessionKind;

    /// Current X11 geometry is fresher than the last OCR-matched rectangle after the game moves.
    #[test]
    fn overlay_prefers_current_x11_geometry_then_uses_the_ocr_match() {
        let x11 = WindowRect {
            x: 50,
            y: 60,
            width: 1600,
            height: 900,
        };
        let matched = WindowRect {
            x: 1920,
            y: 0,
            width: 1920,
            height: 1080,
        };

        assert_eq!(
            preferred_game_rect(Some(x11), Some(matched)),
            Some((x11, GameRectOrigin::X11))
        );
        assert_eq!(
            preferred_game_rect(None, Some(matched)),
            Some((matched, GameRectOrigin::MatchedCapture))
        );
        assert_eq!(preferred_game_rect(None, None), None);
    }

    #[test]
    fn linux_game_geometry_waits_for_a_located_game_capture() {
        let monitor = WindowRect {
            x: 1920,
            y: 0,
            width: 1920,
            height: 1080,
        };

        assert_eq!(game_geometry_from_sources(None, Some(monitor), true), None);
        assert_eq!(
            game_geometry_from_sources(Some(monitor), None, true),
            Some(game_window_geometry(1920, 1080, 1920, 0))
        );
    }

    /// Exact X11 geometry needs no advice, including for XWayland under a Wayland session.
    #[test]
    fn an_exact_window_match_says_nothing() {
        assert!(placement_notice(true, SessionKind::X11).is_none());
        assert!(placement_notice(true, SessionKind::Wayland).is_none());
    }

    /// An OCR match can supply monitor geometry without proving that the game fills that monitor.
    /// Wayland players still need the display-mode guidance in that case.
    #[test]
    fn a_missing_exact_window_on_wayland_names_borderless_and_fullscreen() {
        let notice = placement_notice(false, SessionKind::Wayland)
            .expect("a Wayland session without exact window geometry has something to say");
        let lower = notice.to_lowercase();
        assert!(lower.contains("borderless"), "notice was: {notice}");
        assert!(lower.contains("fullscreen"), "notice was: {notice}");
    }

    /// The strip is placed from the game's X11 rectangle, which is physical pixels, through GTK
    /// calls that take logical ones. At scale 2 the physical rect must halve or the strip maps
    /// off-screen: the numbers are the live case, a 2880x1800 panel at 544,2160 under a 4K
    /// monitor, where the unscaled strip landed at y=6086 on a 3960-pixel-tall screen.
    #[test]
    fn a_hidpi_scale_halves_the_physical_rect_for_gtk() {
        let physical = OverlayGeometry {
            x: 1180,
            y: 3042,
            width: 1610,
            height: 300,
        };
        assert_eq!(
            logical_for_gtk(physical, 2),
            OverlayGeometry {
                x: 590,
                y: 1521,
                width: 805,
                height: 150,
            }
        );
    }

    /// Scale 1 is the only case the overlay was ever verified on before, and it must stay
    /// byte-for-byte what it was.
    #[test]
    fn scale_one_leaves_the_rect_alone() {
        let physical = OverlayGeometry {
            x: 477,
            y: 605,
            width: 966,
            height: 180,
        };
        assert_eq!(logical_for_gtk(physical, 1), physical);
    }

    /// A backend that reports no scale must not collapse the strip to nothing.
    #[test]
    fn a_missing_scale_is_treated_as_one() {
        let physical = OverlayGeometry {
            x: 477,
            y: 605,
            width: 966,
            height: 180,
        };
        assert_eq!(logical_for_gtk(physical, 0), physical);
        assert_eq!(logical_for_gtk(physical, -1), physical);
    }

    #[test]
    fn a_missing_window_on_an_x11_session_also_explains_itself() {
        assert!(placement_notice(false, SessionKind::X11).is_some());
    }
}
