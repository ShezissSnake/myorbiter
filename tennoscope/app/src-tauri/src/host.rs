//! What the game watcher asks of the program it runs in: today only the player's switch for
//! keeping pictures of reward cards that read poorly. The program installs its answer once, at
//! its start; until then, and in tests, every answer is "nothing said".

use std::sync::OnceLock;

/// The program the game watcher runs in.
pub trait Host: Send + Sync + 'static {
    /// The player's "keep pictures of reward cards that read poorly" switch: `Some(true)` on,
    /// `Some(false)` off (kept pictures are removed), `None` while nothing has been said.
    fn keep_card_pictures(&self) -> Option<bool>;
}

static HOST: OnceLock<Box<dyn Host>> = OnceLock::new();

/// Installs the program's answers, once. False when one was already installed; that one stays.
pub fn install(host: Box<dyn Host>) -> bool {
    install_in(&HOST, host)
}

/// The switch as the installed program reports it; `None` when no program is installed.
pub(crate) fn keep_card_pictures() -> Option<bool> {
    keep_card_pictures_in(&HOST)
}

fn install_in(slot: &OnceLock<Box<dyn Host>>, host: Box<dyn Host>) -> bool {
    slot.set(host).is_ok()
}

fn keep_card_pictures_in(slot: &OnceLock<Box<dyn Host>>) -> Option<bool> {
    slot.get()?.keep_card_pictures()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    };

    /// A program that answers `answer` and counts how often it was asked.
    struct StandIn {
        answer: Option<bool>,
        asked: Arc<AtomicUsize>,
    }

    impl Host for StandIn {
        fn keep_card_pictures(&self) -> Option<bool> {
            self.asked.fetch_add(1, Ordering::Relaxed);
            self.answer
        }
    }

    #[test]
    fn with_no_program_installed_nothing_has_been_said() {
        let slot = OnceLock::new();
        assert_eq!(keep_card_pictures_in(&slot), None);
    }

    #[test]
    fn the_installed_program_is_asked_and_a_second_one_is_refused() {
        let slot = OnceLock::new();
        let asked = Arc::new(AtomicUsize::new(0));
        let first = StandIn {
            answer: Some(false),
            asked: Arc::clone(&asked),
        };
        assert!(install_in(&slot, Box::new(first)));
        assert_eq!(keep_card_pictures_in(&slot), Some(false));
        assert_eq!(asked.load(Ordering::Relaxed), 1);
        let second = StandIn {
            answer: Some(true),
            asked: Arc::new(AtomicUsize::new(0)),
        };
        assert!(!install_in(&slot, Box::new(second)), "the first program stays");
        assert_eq!(keep_card_pictures_in(&slot), Some(false));
        assert_eq!(asked.load(Ordering::Relaxed), 2);
    }
}
