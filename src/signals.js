// Each signal turns one piece of data into a chance that Bitcoin finishes above the strike.
// A signal returns null when its data is missing or it has nothing to say, and is then left out.
import { clamp, logit, sigmoid, trend, volPerSecond } from "./maths.js";

const above = (price, strike, spot) => sigmoid((price - strike) / Math.max(10, Math.abs(strike - spot) * 0.5));

export const SIGNALS = {
  // Kalshi settles on a 60-second average, so this follows the same kind of average.
  settlement_proxy: { weight: 1.2, read: (d, m) => d.trades && { p: above(d.trades.average60, m.strike, d.trades.average60), confidence: 0.5 } },

  // Carry the recent straight-line trend forward to the close, at half strength on longer markets.
  momentum: { weight: 1, read: (d, m) => {
    if (!d.candles || !d.trades) return null;
    const { slope, fit } = trend(d.candles.slice(-15));
    const projected = d.trades.last + (slope / 60) * m.secondsLeft * (m.minutes > 30 ? 0.5 : 1);
    return { p: above(projected, m.strike, d.trades.last), confidence: fit || 0.5 };
  } },

  // The original called this "mean_reversion", but it follows the move, so it is named for what it does.
  continuation_15m: { weight: 0.8, read: (d) => {
    if (!d.candles || d.candles.length < 16) return null;
    const move = d.candles.at(-1) / d.candles.at(-16) - 1;
    return Math.abs(move) > 0.0015 ? { p: 0.5 + clamp(move * 60, -0.15, 0.15), confidence: Math.min(1, Math.abs(move) * 200) } : null;
  } },

  order_book: { weight: 0.8, read: (d) => d.book && { p: 0.5 + Math.tanh(d.book.imbalance * 3) * 0.3, confidence: Math.min(0.8, Math.abs(d.book.imbalance) * 2.5) } },

  // Crowded longs pay high funding, which leans the other way.
  funding: { weight: 1, read: (d) => d.funding && { p: 0.5 - Math.tanh(d.funding.rate * 80) * 0.3, confidence: Math.min(0.8, Math.abs(d.funding.rate) * 200) } },

  dvol_regime: { weight: 0.5, read: (d) => {
    if (!d.dvol) return null;
    const { now, change1h } = d.dvol;
    const [p, confidence] = now > 70 ? [0.57, 0.45] : now > 60 ? [0.54, 0.4] : now < 30 ? [0.46, 0.35] : now < 40 ? [0.48, 0.35] : [0.5, 0.3];
    return change1h > 5 ? { p: p + 0.03, confidence: confidence + 0.1 } : { p, confidence };
  } },

  fear_greed: { weight: 0.5, read: (d, m) => {
    if (!d.fearGreed || m.minutes <= 30) return null;
    const { value } = d.fearGreed;
    const extreme = value < 25 ? 25 - value : value > 75 ? 75 - value : 0;
    return Math.abs(extreme) > 5 ? { p: 0.5 + extreme * 0.002, confidence: Math.min(0.5, Math.abs(extreme) * 0.02) } : null;
  } },
};

/** Weighted average in log-odds, plus how far apart the signals are. */
export function combine(votes) {
  const total = votes.reduce((sum, v) => sum + v.weight * v.confidence, 0);
  if (!(total > 0)) return { p: 0.5, disagreement: 1, count: 0 };
  const average = (f) => votes.reduce((sum, v) => sum + v.weight * v.confidence * f(v), 0) / total;
  const centre = average((v) => v.p);
  return {
    p: sigmoid(average((v) => logit(clamp(v.p, 0.0001, 0.9999)))),
    disagreement: Math.sqrt(average((v) => (v.p - centre) ** 2)),
    count: votes.length,
  };
}

/** Is the price trending? Compares the net move with the total distance travelled. */
export function regime(closes) {
  const travelled = closes.slice(1).reduce((sum, c, i) => sum + Math.abs(c - closes[i]), 0);
  const move = Math.abs(closes.at(-1) - closes[0]);
  const efficiency = travelled ? move / travelled : 0;
  if (efficiency > 0.4 && move / closes[0] >= 0.0005) return "TRENDING";
  return efficiency < 0.2 ? "RANGING" : "TRANSITIONAL";
}

export function forecast(data, market) {
  const votes = Object.entries(SIGNALS).flatMap(([name, { weight, read }]) => {
    const v = read(data, market);
    return v && Number.isFinite(v.p) && v.confidence > 0 ? [{ name, weight, ...v }] : [];
  });
  return {
    ...combine(votes), votes,
    spot: data.trades?.last ?? NaN,
    regime: data.candles?.length >= 60 ? regime(data.candles) : "UNKNOWN",
    sigma: data.candles?.length >= 60 ? volPerSecond(data.candles) * Math.sqrt(market.secondsLeft) : NaN,
    vol: data.dvol?.now ?? NaN,
  };
}
