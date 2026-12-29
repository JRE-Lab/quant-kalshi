// Every gate must pass before a bet is allowed. A gate that cannot be checked counts as a block.
// The only exception is a gate marked "optional", which needs a paid feed and is skipped without it.
const cents = (x) => `${(x * 100).toFixed(1).replace(/\.0$/, "")}c`;
const pct = (x) => `${(x * 100).toFixed(1)}%`;
const n2 = (x) => x.toFixed(2);
const sign = (x) => (x > 0 ? "yes" : "no");

export const GATES = [
  // The market itself
  { name: "NO_QUOTE", group: "Market", why: "Both sides must have a real price", test: (c) => c.yesAsk > 0 && c.yesAsk < 1 && c.noAsk > 0 && c.noAsk < 1, show: (c) => `YES ${cents(c.yesAsk)}, NO ${cents(c.noAsk)}` },
  { name: "STALE_QUOTE", group: "Market", why: "An old price is not a price", test: (c, l) => c.quoteAgeMs >= 0 && c.quoteAgeMs <= l.maxQuoteAgeMs, show: (c, l) => `${c.quoteAgeMs} ms old, limit ${l.maxQuoteAgeMs}` },
  { name: "SPREAD", group: "Market", why: "Wide markets cost too much, unless the edge is large", test: (c, l) => c.spread >= 0 && (c.spread <= c.m.maxSpread || c.edge >= l.wideSpreadEdge), show: (c) => `${cents(c.spread)}, limit ${cents(c.m.maxSpread)}` },
  { name: "DEPTH", group: "Market", why: "There must be enough on offer to fill the bet", test: (c, l) => c.depth >= l.minDepth, show: (c, l) => `${Math.floor(c.depth)} contracts, need ${l.minDepth}` },
  { name: "STRIKE_DISTANCE", group: "Market", why: "Too close to the strike is a coin flip", test: (c, l) => c.sigma > 0 && Math.abs(c.spot - c.strike) >= l.strikeSigmas * c.sigma, show: (c, l) => `$${Math.abs(c.spot - c.strike).toFixed(0)} away, need $${(l.strikeSigmas * c.sigma).toFixed(0)}` },

  // The price being paid
  { name: "PRICE_FLOOR", group: "Price", why: "No long shots", test: (c) => c.price >= c.m.minPrice, show: (c) => `${cents(c.price)}, floor ${cents(c.m.minPrice)}` },
  { name: "PRICE_CEILING", group: "Price", why: "No near-certain contracts with little left to gain", test: (c) => c.price <= c.m.maxPrice, show: (c) => `${cents(c.price)}, ceiling ${cents(c.m.maxPrice)}` },
  { name: "CONTRARIAN_YES", group: "Price", why: "A cheap YES with a big edge on a 15-minute market is usually a model error", test: (c, l) => c.edge <= 1 && c.price > 0 && !(c.m.minutes <= 15 && c.side === "YES" && c.price < l.contrarianPrice && c.edge >= l.contrarianEdge), show: (c) => `${c.side} at ${cents(c.price)}` },

  // The forecast
  { name: "ENSEMBLE_SIZE", group: "Forecast", why: "There must be enough signals to trust", test: (c, l) => c.count >= l.minSignals, show: (c, l) => `${c.count} signals, need ${l.minSignals}` },
  { name: "DISAGREEMENT", group: "Forecast", why: "The signals must broadly agree", test: (c, l) => c.disagreement >= 0 && c.disagreement <= disagreementLimit(c, l), show: (c, l) => `${n2(c.disagreement)}, limit ${n2(disagreementLimit(c, l))}` },
  { name: "CONVICTION", group: "Forecast", why: "The forecast must be well away from 50%", test: (c, l) => c.p >= 0 && c.p <= 1 && Math.abs(c.p - 0.5) >= l.minConviction, show: (c, l) => `${pct(Math.abs(c.p - 0.5))} from even, need ${pct(l.minConviction)}` },
  { name: "SCORE", group: "Forecast", why: "Overall quality score, stricter early in the market", test: (c) => c.score >= c.scoreNeeded, show: (c) => `${n2(c.score)}, need ${n2(c.scoreNeeded)}` },

  // The edge
  { name: "MISPRICING", group: "Edge", why: "The forecast must clearly differ from the price", test: (c, l) => c.mispricing >= l.minMispricing, show: (c, l) => `${pct(c.mispricing)} gap, need ${pct(l.minMispricing)}` },
  { name: "EDGE_MIN", group: "Edge", why: "Minimum edge after slippage, raised in poor conditions", test: (c) => c.edge >= c.edgeNeeded, show: (c) => `${pct(c.edge)}, need ${pct(c.edgeNeeded)}` },
  { name: "EDGE_CAP", group: "Edge", why: "An edge this big usually means the model is wrong", test: (c, l) => Math.abs(c.edge) < l.maxEdge[c.side], show: (c, l) => `${pct(c.edge)}, cap ${pct(l.maxEdge[c.side])}` },
  { name: "EDGE_DEAD_ZONE", group: "Edge", why: "Edges in this band were not reliable", test: (c, l) => c.edge < l.deadZone[0] || (c.edge >= l.deadZone[1] && c.edge <= 1), show: (c, l) => `${pct(c.edge)}, avoid ${pct(l.deadZone[0])} to ${pct(l.deadZone[1])}` },
  { name: "EV_AFTER_FEES", group: "Edge", why: "Still worth it after Kalshi's fee", test: (c) => c.ev > 0, show: (c) => sign(c.ev) },
  { name: "WORST_CASE", group: "Edge", why: "Still worth it after also paying the full spread", test: (c, l) => c.ev - c.spread / c.price >= l.minWorstCase, show: (c) => sign(c.ev - c.spread / c.price) },

  // Conditions
  { name: "TRENDING", group: "Conditions", why: "The model was unreliable in strong trends", test: (c) => ["RANGING", "TRANSITIONAL"].includes(c.regime), show: (c) => c.regime.toLowerCase() },
  { name: "TRANSITIONAL", group: "Conditions", why: "Nor when the market was between states", test: (c) => ["RANGING", "TRENDING"].includes(c.regime), show: (c) => c.regime.toLowerCase() },
  { name: "EXTREME_VOLATILITY", group: "Conditions", why: "Stay out of chaotic markets", test: (c, l) => c.vol > 0 && c.vol < l.extremeVol, show: (c, l) => `${c.vol.toFixed(0)}%, limit ${l.extremeVol}%` },
  { name: "TOXIC_FLOW", group: "Conditions", why: "Informed traders active on Coinbase and CME at once", optional: (c) => c.vpin == null, needs: "Databento", test: (c, l) => c.vpin.every(Number.isFinite) && !c.vpin.every((v) => v > l.maxVpin), show: (c) => c.vpin.map(n2).join(" and ") },
  { name: "NEWS_BLACKOUT", group: "Conditions", why: "No bets around major economic releases", test: (c) => Array.isArray(c.blackouts) && c.now > 0 && !c.blackouts.some((b) => !(c.now < Date.parse(b.from) || c.now > Date.parse(b.to))), show: (c) => (Array.isArray(c.blackouts) ? `${c.blackouts.length} on the calendar` : "calendar missing") },

  // Timing
  { name: "TIME_LEFT", group: "Timing", why: "Never in the final moments", test: (c) => c.minutesLeft >= c.m.lastMinutes, show: (c) => `${c.minutesLeft.toFixed(1)} min left, need ${c.m.lastMinutes}` },
  { name: "LATE_ENTRY", group: "Timing", why: "In the last two minutes, only a tight market with a bigger edge", test: (c) => c.minutesLeft > 2 || (c.minutesLeft > 1 ? c.edge >= 0.05 && c.spread <= 0.06 : c.minutesLeft > 0 && c.edge >= 0.055 && c.spread <= 0.05), show: (c) => `${c.minutesLeft.toFixed(1)} min left` },

  // Account limits
  { name: "DAILY_BETS", group: "Account", why: "A cap on bets per day", test: (c, l) => c.betsToday >= 0 && c.betsToday < l.maxDailyBets, show: (c, l) => `${c.betsToday} of ${l.maxDailyBets}` },
  { name: "DAILY_LOSS", group: "Account", why: "Stop for the day at the loss limit", test: (c) => c.lossToday >= 0 && c.lossToday < c.m.maxDailyLoss, show: (c) => `limit $${c.m.maxDailyLoss}` },
  { name: "DRAWDOWN_HALT", group: "Account", why: "Stop completely after a large fall from the peak", test: (c, l) => c.drawdown >= 0 && c.drawdown < l.maxDrawdown, show: (c, l) => `limit ${pct(l.maxDrawdown)}` },
  { name: "REPEAT_BET", group: "Account", why: "Not the same bet twice in a row", test: (c, l) => c.secondsSinceSameBet >= l.repeatSeconds, show: (c, l) => `wait ${l.repeatSeconds} seconds` },
  { name: "ONE_PER_MARKET", group: "Account", why: "One bet per 15-minute market", test: (c) => c.betsOnMarket >= 0 && (!c.m.onePerMarket || c.betsOnMarket === 0), show: (c) => `${c.betsOnMarket} so far` },
];

/** More signals means each one matters less, so the limit tightens as they are added. */
const disagreementLimit = (c, l) => Math.max(c.m.maxDisagreement, Math.min(l.disagreementCap, l.disagreementBase + l.disagreementSlope / Math.sqrt(c.count)));

const NUMBERS = ["yesAsk", "noAsk", "quoteAgeMs", "spread", "depth", "spot", "strike", "sigma", "price", "p", "count", "disagreement", "score", "scoreNeeded",
  "mispricing", "edge", "edgeNeeded", "ev", "vol", "now", "minutesLeft", "betsToday", "lossToday", "drawdown", "secondsSinceSameBet", "betsOnMarket"];

/** Anything that should be a number but is not becomes NaN, which fails every comparison. */
const strict = (c) => ({ ...c, ...Object.fromEntries(NUMBERS.map((k) => [k, typeof c[k] === "number" ? c[k] : NaN])) });

/** Runs every gate, not just up to the first failure, so all the reasons are visible. */
export function runGates(raw, limits, gates = GATES) {
  const context = strict(raw);
  return gates.map(({ name, group, why, test, show, optional, needs }) => {
    const row = { name, group, why };
    try {
      if (optional?.(context)) return { ...row, status: "skipped", detail: `needs ${needs}` };
      return { ...row, status: test(context, limits) === true ? "pass" : "block", detail: show(context, limits) };
    } catch {
      return { ...row, status: "block", detail: "data missing" };
    }
  });
}
