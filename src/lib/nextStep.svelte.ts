// The one next step an empty page offers (core/emptyWhy.ts), and the little the rule needs that
// only the app knows. The app hands over what each step does once, at start: `tennoscope` opens
// the TennoScope panel and nothing more (Full mode is turned on there, beside its warning, never
// from a page), `sync` is the Sync button's own read.

import type { Model } from "./core/model";
import { emptyWhy, type EmptyPage, type EmptyStep, type EmptyWhy, type ReadState } from "./core/emptyWhy";
import { noInventoryRead } from "./core/listGuard";

class NextStep {
  /** Why there's no TennoScope here (set by the app): a console player, or macOS. */
  without = $state<ReadState["without"]>(null);
  /**
   * TennoScope's Full mode report (set by the app, as `mkt.fullMode` is), held here as state so an
   * empty page's words change the moment TennoScope's mode does.
   */
  fullMode = $state<boolean | null>(null);
  /** TennoScope's reads are failing (set by the app from its `fault`, core/readerFault.ts). */
  failing = $state(false);
  /** TennoScope is being started and hasn't reported yet (set by the app; core/emptyWhy.ts `starting`). */
  starting = $state(false);
  private steps: Partial<Record<EmptyStep, () => void>> = {};
  /** What each step does, from the app. */
  provide(steps: Partial<Record<EmptyStep, () => void>>) {
    this.steps = steps;
  }
  /** Whether the app gave this step (a page drawn on its own, in a test, has none). */
  can(step: EmptyStep) {
    return !!this.steps[step];
  }
  take(step: EmptyStep) {
    this.steps[step]?.();
  }
  /** Where reading stands for this model, for the rule. */
  state(model: Model): ReadState {
    return { nothingRead: noInventoryRead(model), noItems: model.catalogByUnique.size === 0, fullMode: this.fullMode, without: this.without, failing: this.failing, starting: this.starting };
  }
  /** `page`'s reason and step for this model; null once there is something true to show. */
  why(page: EmptyPage, model: Model): EmptyWhy | null {
    return emptyWhy(page, this.state(model));
  }
}

export const nextStep = new NextStep();
