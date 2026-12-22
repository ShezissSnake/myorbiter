//! The reward and riven overlay windows: where they go, and showing and hiding them over the
//! game. The rectangles they are placed by come from `overlay_window`, which needs no window.

use crate::overlay_window::{
    GameRectOrigin, OverlayGeometry, WindowRect, game_geometry_from_sources, placement_notice,
    reward_overlay_geometry, riven_overlay_geometry, warframe_window_rect_with_origin,
};
#[cfg(target_os = "linux")]
use crate::overlay_window::logical_for_gtk;
use tauri::{Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

fn overlay_geometry(
    window: &WebviewWindow,
    cards: usize,
    game_rect: Option<WindowRect>,
) -> tauri::Result<Option<OverlayGeometry>> {
    let monitor = if game_rect.is_none() {
        window
            .primary_monitor()?
            .or(window.current_monitor()?)
            .or_else(|| window.available_monitors().ok()?.into_iter().next())
    } else {
        None
    };
    Ok(game_rect
        .map(|rect| reward_overlay_geometry(rect.width, rect.height, rect.x, rect.y, cards))
        .or_else(|| {
            monitor.map(|monitor| {
                let size = monitor.size();
                let position = monitor.position();
                reward_overlay_geometry(size.width, size.height, position.x, position.y, cards)
            })
        }))
}

fn game_geometry(window: &WebviewWindow) -> tauri::Result<Option<OverlayGeometry>> {
    let game_rect = warframe_window_rect_with_origin().map(|(rect, _)| rect);
    let monitor = if game_rect.is_none() {
        window
            .primary_monitor()?
            .or(window.current_monitor()?)
            .or_else(|| window.available_monitors().ok()?.into_iter().next())
            .map(|monitor| {
                let size = monitor.size();
                let position = monitor.position();
                WindowRect {
                    x: position.x,
                    y: position.y,
                    width: size.width,
                    height: size.height,
                }
            })
    } else {
        None
    };
    Ok(game_geometry_from_sources(
        game_rect,
        monitor,
        cfg!(target_os = "linux"),
    ))
}

fn riven_geometry(window: &WebviewWindow) -> tauri::Result<Option<OverlayGeometry>> {
    // The game window, or failing that (off Linux) the monitor.
    Ok(game_geometry(window)?.map(|r| riven_overlay_geometry(r.width, r.height, r.x, r.y)))
}

fn configure_reward_overlay(
    window: &WebviewWindow,
    cards: usize,
    game_rect: Option<WindowRect>,
) -> tauri::Result<()> {
    let geometry = overlay_geometry(window, cards, game_rect)?;
    if let Some(geometry) = geometry {
        window.set_size(PhysicalSize::new(geometry.width, geometry.height))?;
        window.set_position(PhysicalPosition::new(geometry.x, geometry.y))?;
    }
    // The three that make this a strip over a game rather than a window: no activation (so clicking
    // nothing steals the game's focus), no hit testing (so the pointer passes through), topmost.
    // On Windows these are exactly `WS_EX_NOACTIVATE`, `WS_EX_TRANSPARENT | WS_EX_LAYERED` and
    // `WS_EX_TOPMOST`; re-asserting topmost on every show is what recovers the z-order after the
    // game has been alt-tabbed back to the front.
    window.set_focusable(false)?;
    window.set_ignore_cursor_events(true)?;
    window.set_always_on_top(true)?;
    #[cfg(windows)]
    make_layered_visible(window);
    // Escape hatch for the one failure this cannot be tested for from here: a WebView2 child HWND
    // under `WS_EX_LAYERED` with no layer attributes is the likeliest way `transparent: true` comes
    // out invisible or black on a real Windows machine. Setting a colour makes the strip opaque,
    // uglier but readable, and costs nothing when unset.
    if std::env::var_os("TENNOSCOPE_OPAQUE_OVERLAY").is_some() {
        window.set_background_color(Some(tauri::window::Color(14, 16, 22, 255)))?;
    }
    Ok(())
}

/// Put the overlay above the game on any window manager or compositor.
///
/// The window is made *override-redirect*, which takes it out of the window manager's hands
/// altogether: it is never reparented, restacked, or tiled, and its position is the one we give
/// it. That is what makes the behaviour identical everywhere. The alternatives each cover only
/// part of the field: `wlr-layer-shell` is absent on GNOME, `_NET_WM_STATE_ABOVE` is ignored by
/// sway, and neither can be relied on to beat a fullscreen game.
///
/// It only works because the whole app runs on X11 (see `run`), in the same display server and the
/// same coordinate space as the Wine/Proton game window it has to line up with.
///
/// Focus is the one thing override-redirect does not settle by itself on a wlroots compositor
/// (sway, and anything else built on wlroots). `set_accept_focus(false)` only clears the ICCCM
/// `WM_HINTS` input field, which pure X11 window managers honour but which sway's XWayland
/// override-redirect path (`unmanaged_handle_map` in `sway/desktop/xwayland.c`) never looks at:
/// it decides purely from `_NET_WM_WINDOW_TYPE`, and a plain GTK window (type `NORMAL`, or no type
/// at all) is treated as *wanting* focus, so sway hands the overlay's surface keyboard focus and
/// activation the instant it maps. For a native-Wayland game client (`PROTON_ENABLE_WAYLAND=1`,
/// e.g. the `warframe-wayland` launcher) that focus steal deactivates its `xdg_toplevel`, and
/// winewayland.drv's fullscreen-focus-loss handling can leave the game's own render loop stalled
/// Confirmed live: the game froze on-screen the instant the overlay mapped, and refocusing it
/// with `swaymsg '[app_id="warframe.x64.exe"] focus'` was what unstuck it. XWayland Warframe never
/// showed this because the game's own window shares the same X11/XWM focus semantics as the
/// overlay there, and winex11.drv's borderless mode does not tie itself to activation the same way.
///
/// The fix is to give the override-redirect window a `_NET_WM_WINDOW_TYPE` that is on wlroots'
/// exclusion list for `wlr_xwayland_or_surface_wants_focus` (utility, tooltip, notification, menu,
/// splash, combo, dnd, or a popup/dropdown menu) instead of the default `NORMAL`. `Utility` is the
/// closest fit for a strip that only ever displays, never accepts input.
#[cfg(target_os = "linux")]
fn show_over_game(window: &WebviewWindow, geometry: OverlayGeometry) -> bool {
    use gtk::prelude::{GtkWindowExt, WidgetExt};

    let Ok(gtk_window) = window.gtk_window() else {
        return false;
    };
    gtk_window.set_accept_focus(false);
    // Override-redirect has to be set while the window is unmapped, or the window manager has
    // already taken it. Realizing first is what creates the underlying window to set it on.
    gtk_window.realize();
    let Some(gdk_window) = gtk_window.window() else {
        return false;
    };
    gdk_window.set_override_redirect(true);
    // Stops wlroots compositors (sway) from handing this window keyboard focus/activation on map
    // See the doc comment above for why that matters beyond just stealing input.
    gdk_window.set_type_hint(gtk::gdk::WindowTypeHint::Utility);
    let logical = logical_for_gtk(geometry, gdk_window.scale_factor());
    let width = i32::try_from(logical.width).unwrap_or(966);
    let height = i32::try_from(logical.height).unwrap_or(180);
    // The overlay is one column per card, sized to the game's own card block, so extra width is
    // shared out and every column renders wider than the reward it sits under. `set_default_size`
    // is only a hint; `set_size_request` is the part that pins it.
    gtk_window.set_size_request(width, height);
    gtk_window.resize(width, height);
    gtk_window.move_(logical.x, logical.y);
    gtk_window.show_all();
    // Nothing else will restack us, so raising is ours to do, and the move is reissued because a
    // position set before the window is on screen is not always the one it keeps.
    gdk_window.raise();
    gtk_window.move_(logical.x, logical.y);
    // Click-through is the property that is felt: without it the strip is an input-grabbing surface
    // over the game and the pointer catches on it for as long as the overlay is up.
    let _ = window.set_ignore_cursor_events(true);
    true
}

/// Both ends of the overlay's life are traced, because "the overlay lingered" has several possible
/// owners (the poller not noticing the screen went, the monitor not acting on it, or the hide
/// call itself not taking effect), and they are indistinguishable from outside.
/// Click-through on Windows (`set_ignore_cursor_events`) makes the window `WS_EX_LAYERED`, and
/// a layered window is not drawn at all until `SetLayeredWindowAttributes` (or
/// `UpdateLayeredWindow`) has been called for it, which tao never does: the overlay was shown and
/// stayed invisible. Full opacity at the layer level, so what the page draws is what shows.
#[cfg(windows)]
fn make_layered_visible(window: &WebviewWindow) {
    if let Ok(hwnd) = window.hwnd() {
        let ok = win_capture::make_layered_visible(hwnd.0);
        // At Info, unlike the other overlay traces: a release build keeps it, so a report of an
        // invisible overlay on Windows says whether the window was made drawable at all.
        log::info!("[DEBUG-overlay] layered attributes set: {ok}");
    }
}

fn trace_overlay(action: &str) {
    log::debug!("[DEBUG-overlay] {action}");
}

/// `cards` is how many rewards are on screen, so the strip lands on the block the game actually
/// drew rather than on a four-card block it may not have.
pub fn show_reward_overlay(app: &tauri::AppHandle, cards: usize) -> Option<&'static str> {
    // Turned off in orbiter's settings: the cards are still read (orbiter still picks), just not drawn.
    if !crate::orbiter_bridge::overlay_enabled("reward") {
        trace_overlay("reward overlay off in orbiter");
        return None;
    }
    let located = warframe_window_rect_with_origin();
    let notice = placement_notice(
        matches!(located, Some((_, GameRectOrigin::X11))),
        crate::reward_capture::session_kind(),
    );
    let game_rect = located.map(|(rect, _)| rect);
    if let Some(window) = app.get_webview_window("reward-overlay") {
        let _ = app.run_on_main_thread(move || {
            trace_overlay(&format!("show cards={cards}"));
            #[cfg(target_os = "linux")]
            if let Ok(Some(geometry)) = overlay_geometry(&window, cards, game_rect)
                && show_over_game(&window, geometry)
            {
                trace_overlay(&format!(
                    "shown override-redirect {}x{} at {},{}",
                    geometry.width, geometry.height, geometry.x, geometry.y
                ));
                return;
            }
            let _ = configure_reward_overlay(&window, cards, game_rect);
            let _ = window.show();
            // Showing a window puts it at the top of its own band, which on Windows is enough to
            // drop it out of the topmost band it was placed in. Re-asserting after the show is what
            // keeps the strip above a borderless game rather than behind it.
            let _ = window.set_always_on_top(true);
            #[cfg(windows)]
            make_layered_visible(&window);
            trace_overlay("shown via plain window");
        });
    }
    notice
}

pub fn hide_reward_overlay(app: &tauri::AppHandle) {
    // The cards are gone; orbiter stops showing a pick for them.
    crate::orbiter_bridge::publish_cards(&[]);
    if let Some(window) = app.get_webview_window("reward-overlay") {
        let _ = app.run_on_main_thread(move || {
            trace_overlay("hide");
            let _ = window.hide();
            trace_overlay("hidden");
        });
    }
}

/// orbiter's riven cycle over the game (see `orbiter_bridge::read_riven`).
pub fn show_riven_overlay(app: &tauri::AppHandle) {
    if !crate::orbiter_bridge::overlay_enabled("riven") {
        trace_overlay("riven overlay off in orbiter");
        return;
    }
    if let Some(window) = app.get_webview_window("riven-overlay") {
        let _ = app.run_on_main_thread(move || {
            trace_overlay("show riven");
            let Ok(Some(geometry)) = riven_geometry(&window) else {
                trace_overlay("riven show deferred until capture locates the game");
                return;
            };
            #[cfg(target_os = "linux")]
            if show_over_game(&window, geometry) {
                return;
            }
            let _ = window.set_size(PhysicalSize::new(geometry.width, geometry.height));
            let _ = window.set_position(PhysicalPosition::new(geometry.x, geometry.y));
            let _ = window.set_focusable(false);
            let _ = window.set_ignore_cursor_events(true);
            let _ = window.show();
            let _ = window.set_always_on_top(true);
            #[cfg(windows)]
            make_layered_visible(&window);
        });
    }
}

pub fn hide_riven_overlay(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("riven-overlay") {
        let _ = app.run_on_main_thread(move || {
            trace_overlay("hide riven");
            let _ = window.hide();
        });
    }
}
