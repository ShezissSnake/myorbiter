import { proxyProblem, proxyUpdateCheck } from "./backend";

// A proxy set in the environment that MyOrbiter can't use stops every request and connection but the update check
// (presence.rs, `route_from`): the reason, for the places that say a service can't be reached,
// since waiting or trying again changes nothing until the proxy is changed and MyOrbiter
// restarted. `through`: then, the variable whose proxy the update check itself goes through
// (`proxy_update_check`), for the words on choosing a channel; null when it would go straight or
// fail. Read once: the environment is read once a start.
export const proxy = $state<{ problem: string | null; through: string | null }>({ problem: null, through: null });

/**
 * Whether a read the window makes itself (with `fetch`, so through neither the agent nor the
 * sockets) may go out, from the answer of `proxy_problem`: only once it has come in, and only
 * when no proxy set is one that can't be used. An answer that fails counts as a stop: the route
 * can't be known, so nothing goes around it.
 */
export function windowMayAsk(answer: Promise<string | null>): Promise<boolean> {
  return answer.then(
    (problem) => problem == null,
    () => false,
  );
}

const answer = proxyProblem();

/**
 * Settles once `proxy` holds this start's answers (or they failed: then as with no proxy, as
 * before). Both are set in the same turn, so the words never show the reason without what follows
 * from it; the Updates store waits for this before it shows anything (updates.svelte.ts, `start`),
 * so its words on the channel never change at start. A test may put another promise here.
 */
export const proxyRead: { done: Promise<unknown> } = {
  done: Promise.all([answer, proxyUpdateCheck().catch(() => null)])
    .then(([p, t]) => {
      proxy.problem = p;
      proxy.through = p ? t : null;
    })
    .catch(() => {}),
};

/** `windowMayAsk` for this start's answer: waits for it if it hasn't come in yet. */
export const mayAskFromWindow = (): Promise<boolean> => windowMayAsk(answer);
