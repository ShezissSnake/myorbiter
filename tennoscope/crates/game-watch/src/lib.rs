//! Watching the game: the screen capture, the reward-card reading and recognition, the game log's
//! state machines and the overlay geometry, without Tauri and without a runtime of its own.
//!
//! The files came from `app/src-tauri/src/` under the same names. The program it runs in fills the
//! seam in [`host`] and drives the run loop; TennoScope's app does both.
#![forbid(unsafe_code)]

pub mod access;
pub mod host;
pub mod monitor;
pub mod overlay_window;
pub mod reward_capture;
pub mod reward_cards;
pub mod reward_log;
pub mod reward_observer;
pub mod reward_ocr;
pub mod reward_recognition;
pub mod reward_source;
