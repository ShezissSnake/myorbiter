// What MyOrbiter says when a private chat opens in game. The game's log tells that one opened and
// with whom, not who wrote first, so the words don't either. Every text here that names a player
// has a rule of its own in core/redact.ts (NAME_LINES): change the two together.

/** "Private chat with Name", "Private chats with Name, Other". */
export const chatWith = (names: readonly string[]) => `Private chat${names.length === 1 ? "" : "s"} with ${names.join(", ")}`;

/** The notification for the chats that just opened. `rest`: what follows the names, "" left out. */
export function chatNotice(names: readonly string[], rest: readonly string[]): { title: string; body: string } {
  const one = names.length === 1;
  return {
    title: one ? chatWith(names) : `${names.length} private chats opened`,
    body: [one ? "" : chatWith(names), ...rest].filter(Boolean).join(" · "),
  };
}
