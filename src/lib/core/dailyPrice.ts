// What TennoScope's daily price of an item is, in words. It is one figure for two things
// (tennoscope/crates/warframe-acquisition/src/collection_prices.rs, `quotes`): the lower of the
// day's sales median and the day's asking median, and the asking one alone when fewer than three
// sold. The file doesn't say which, so a page calls it the daily price, never what an item sold for,
// except where the trade counts show that none could have been sold (Model.priceIs). A relic's comes
// from sales only.
import type { Model } from "./model";

/** What a daily price is, for a tooltip that speaks of prices in general. */
export const DAILY_PRICE = "The daily price on warframe.market: what it sold for, or what sellers ask when few sold";

/** "sold": from sales alone. "asked": what sellers ask, too few sold that day. "either": can't be told. */
export type PriceIs = "sold" | "asked" | "either";

/** Which of the two an item's daily price is, as far as the price file tells. */
export const priceIs = (m: Pick<Model, "priceIs">, name: string): PriceIs => m.priceIs(name);

/** The tooltip beside an item's daily price: what that price is. */
export function dailyPriceTitle(m: Pick<Model, "price" | "priceIs">, name: string): string {
  const is = priceIs(m, name);
  // No price to say anything of: only what the figure would be.
  if (is === "asked" && m.price(name) == null) return DAILY_PRICE;
  if (is === "sold") return "What it sold for lately on warframe.market";
  return is === "asked" ? "The daily price on warframe.market: what sellers ask, as none or too few sold that day" : DAILY_PRICE;
}
