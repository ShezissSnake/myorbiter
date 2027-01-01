// Settings › Developer options, Copy recent trades: the newest trades as MyOrbiter read them from
// the game's log, to pass on with a fault report. For each, the log's own lines (the other player's
// name already PLAYER: ee_log.rs hides it before they leave the backend), then what MyOrbiter made
// of each item: its name and rank, whether it is a riven, and the listing or auction it matched,
// or none. Reading only: nothing here changes a sale, a listing or a mark.
import type { Sale } from "../backend";
import type { RivenSold } from "./rivenSold";
import { tradedName } from "./tradedName";
import { splitRefinement, tradeKey } from "./trades";
import { setAndPart } from "./usedCopy";

export interface LoggedItem {
  name: string;
  rank: number | null;
  count: number;
  riven?: boolean;
}

/** One trade as the backend gives it (recent_trades): no partner field. */
export interface TradeLines {
  uptime: number;
  at: number | null;
  lines: string[];
  offered: LoggedItem[];
  received: LoggedItem[];
  platinum_offered: number;
  platinum_received: number;
}

export interface RecentTrades {
  session_start: number | null;
  trades: TradeLines[];
}

/** What the other player is called in anything shown or copied. */
export const PLAYER = "PLAYER";

/** The trade's time: UTC from the session's clock, or its uptime when the log had no clock. */
export function tradeTime(t: TradeLines): string {
  if (t.at == null) return `uptime ${t.uptime}`;
  return `${new Date(t.at * 1000).toISOString().replace("T", " ").replace(/\.\d+Z$/, "")} UTC`;
}

const itemWords = (it: LoggedItem) =>
  `${it.count > 1 ? `${it.count} × ` : ""}${it.name}${it.rank != null ? `, rank ${it.rank}` : ""}${it.riven ? ", riven" : ""}`;

/** What an item given in this trade matched: the listing its sale marked, the auction of a riven, or none. */
export function matchOf(it: LoggedItem, key: string, sales: Sale[], rivens: RivenSold[]): string {
  if (it.riven) {
    const r = rivens.find((x) => x.trade === key && x.riven === it.name);
    if (!r) return "none";
    const auctions = r.auctions.length ? `auction ${r.auctions.join(", ")}` : "no auction";
    // The state only: a reason can quote warframe.market's answer, which is not this text's to copy.
    return `${auctions} (${r.state})`;
  }
  // A relic by its name without the refinement ("Axi A1 Relic [Radiant]" is logged as Axi A1 Relic).
  const name = tradedName(splitRefinement(it.name).name, it.rank).toLowerCase();
  const mine = sales.filter((s) => s.trade === key);
  const same = (s: Sale) => {
    const item = tradedName(s.item, s.rank).toLowerCase();
    return item === name || item === `${name} blueprint` || `${item} blueprint` === name || item === `${name} relic`;
  };
  let sold = mine.filter(same);
  let part = false;
  // An imprint is logged by its pet's name ("Imprint of …"), and sold under its breed's ("… Imprint").
  if (!sold.length && /^\s*imprint of\s/i.test(it.name)) sold = mine.filter((s) => / imprint$/i.test(s.item));
  // A part of a whole set given in the trade: logged as the set ("Example Prime Set").
  if (!sold.length) {
    sold = mine.filter((s) => / set$/i.test(s.item) && (setAndPart(s.item, it.name) || name.startsWith(`${s.item.toLowerCase().replace(/ set$/, "")} `)));
    part = sold.length > 0;
  }
  // A line whose copies don't share a whole price is saved in two records: one keeps what the
  // marking did, the other holds the copies one platinum dearer and has no marking of its own
  // (trades.ts › linePriced; a set's sale taken from its parts likewise, soldMarks.ts › takeAs).
  // The two are said as one, under the one marking. Every other record is said by itself: one
  // with a marking of its own, of another rank or refinement, or of another time (a copy logged by
  // hand that the trade took).
  const marked = (s: Sale) => !!s.lowered || !!s.unmarked;
  const dearer = new Map<Sale, Sale>();
  const rest = new Set<Sale>();
  for (const s of sold) {
    if (rest.has(s)) continue;
    const more = sold.find((x) => !marked(x) && !rest.has(x) && !dearer.has(x) && x.item === s.item && (x.rank ?? 0) === (s.rank ?? 0) && (x.subtype ?? "") === (s.subtype ?? "") && x.at === s.at && x.platinum === s.platinum + 1);
    if (!more) continue;
    dearer.set(s, more);
    rest.add(more);
  }
  const said = sold.filter((s) => !rest.has(s)).map((s) => {
    const more = dearer.get(s);
    const was = `logged as ${part ? "part of " : ""}${s.quantity} × ${s.item} at ${s.platinum}p${more ? ` and ${more.quantity} × ${more.item} at ${more.platinum}p` : ""}`;
    if (s.lowered) return `${was}, listing ${s.lowered.listing} marked sold (${s.lowered.count})`;
    if (s.unmarked) return `${was}, ${s.unmarked.listing ? `listing ${s.unmarked.listing}` : "no sure listing"} not marked (${s.unmarked.count})`;
    return `${was}, no listing marked`;
  });
  return said.length ? said.join("; ") : "none";
}

/** The text Copy recent trades puts on the clipboard, newest trade first. */
export function recentTradesText(recent: RecentTrades, sales: Sale[], rivens: RivenSold[]): string {
  if (!recent.trades.length) return "No trade read from the game's log this session.";
  const out: string[] = [];
  recent.trades.forEach((t, i) => {
    const key = tradeKey(recent.session_start, { uptime: t.uptime } as Parameters<typeof tradeKey>[1]);
    out.push(`Trade ${i + 1}: ${tradeTime(t)} (key ${key})`);
    out.push("Log lines:");
    for (const line of t.lines.length ? t.lines : ["(not kept)"]) out.push(`  ${line}`);
    out.push("Read as:");
    for (const it of t.offered) out.push(`  gave ${itemWords(it)}: ${matchOf(it, key, sales, rivens)}`);
    for (const it of t.received) out.push(`  got ${itemWords(it)}`);
    if (t.platinum_offered) out.push(`  gave ${t.platinum_offered}p`);
    if (t.platinum_received) out.push(`  got ${t.platinum_received}p`);
    if (!t.offered.length && !t.received.length && !t.platinum_offered && !t.platinum_received) out.push("  nothing");
    out.push("");
  });
  return out.join("\n").trimEnd();
}
