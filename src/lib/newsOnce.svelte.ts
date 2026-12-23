// What's New on start: opened once, after an update whose changes haven't been seen, and only once
// the saved settings are in (before that, `seen` is the defaults' "everything seen"). App says when
// that is with `ready()`, after the first start's question (FirstRun.svelte) if there is one.
// `ready` is reactive on purpose: the settings arrive (and the check runs, too early) a moment
// before App is ready, and nothing in `seen` changes after that to run the check again.
// `held`: while it is true the check waits (a new install's setup, SetupWizard.svelte, open over
// the start); it runs once that turns false. Once checked, `held` changes nothing.
import { newsSince } from "./whatsNew";

export function whatsNewOnce(seen: () => string, open: () => void, held: () => boolean = () => false) {
  let ready = $state(false);
  let checked = false;
  $effect(() => {
    const s = seen();
    const wait = held();
    if (!ready || checked || wait) return;
    checked = true;
    if (newsSince(s).length) open();
  });
  return {
    ready() {
      ready = true;
    },
  };
}
