// Which game session a read of the game log belongs to, for this run's own bookkeeping (whether a
// session's log was read before, read with no trade in it). A session with a clock line goes by
// its start; one without has none, so each gets an id of this run's own ("nc:1", "nc:2"), new
// whenever the log's uptime goes back (the game started again) or its session line changes. Never
// persisted: a trade's key (tradeKey) stays as it is, so trade history and +rep keep deduplicating.

export interface SessionRead {
  session_start: number | null;
  session: string | null;
  last_event: number | null;
}

/** A tracker of this run's session ids; `of` gives a read's key, the same for each read of one session. */
export function runSessions() {
  let n = 0;
  let id: string | null = null;
  let line: string | null = null;
  let last: number | null = null;
  return {
    of(m: SessionRead): number | string {
      const back = last != null && (m.last_event == null || m.last_event < last);
      if (id == null || back || m.session !== line) id = `nc:${++n}`;
      line = m.session;
      last = m.last_event;
      return m.session_start ?? id;
    },
  };
}
