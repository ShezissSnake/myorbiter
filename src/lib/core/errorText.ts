// The words of a caught error, as the player or the log reads them: one rule for every place that
// takes a leading "Error:" off an error's text. (Some places show an error as it is, without
// taking anything off; they are left as they are.)
//
// What was caught is put as text as it is (`String(e)`: a Rust error comes as its own words, an
// `Error` as "Error: …" and a subclass as "TypeError: …") and a leading "Error:" is taken off, with
// any spacing after it. Nothing else changes: no trim, no cut, no stand-in for empty words. A place
// that wants those does it after. A place that reads only an `Error`'s message passes that in
// (`errorText(e instanceof Error ? e.message : e)`), so a subclass's name and an empty message read
// as they did. Patterns that decide by an error's words (core/marketErrors.ts) read them after this
// step or on the error itself; tests/errorText.test.ts holds the rule against the ones it replaced.

/** The words of what was caught, with a leading "Error:" and the spacing after it taken off. */
export function errorText(e: unknown): string {
  return String(e).replace(/^Error:\s*/, "");
}
