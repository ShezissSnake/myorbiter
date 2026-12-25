// Settings › Developer options: the reward card reads TennoScope kept pictures of, as the list
// shows them and as its copy button puts them on the clipboard.
import type { KeptCardRead } from "../backend";

/** TennoScope's stamp (`20261213T155058.123Z`) as `2026-12-13 15:50:58 UTC`; anything else as it is. */
export function keptTime(stamp: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/.exec(stamp);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]} UTC` : stamp;
}

/** A raw read on one line: its line breaks as " / ". */
export function rawLine(raw: string): string {
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" / ");
}

/** The score as the list shows it: two decimals, or "none". */
export function scoreText(score: number | null): string {
  return score == null ? "none" : score.toFixed(2);
}

/** The list as copied: one read a line, tab-separated (time, raw text, match, score, cards, slot, screen). */
export function keptReadsText(reads: KeptCardRead[]): string {
  const head = ["time (UTC)", "raw", "match", "score", "cards", "slot", "screen"].join("\t");
  const rows = reads.map((r) =>
    [keptTime(r.time), rawLine(r.raw), r.match ?? "none", scoreText(r.score), r.cards ?? "", r.slot ?? "", r.screen ?? ""].join("\t"),
  );
  return [head, ...rows].join("\n");
}
