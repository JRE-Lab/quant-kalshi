// Turns a forecast and a market into a side, an edge and a list of gate results.
import { runGates } from "./gates.js";
import { clamp } from "./maths.js";
import { LIMITS, MARKETS, SIZING } from "./settings.js";

/** Kalshi's general taker fee per contract, rounded up to the cent. */
export const fee = (price, rate = LIMITS.feeRate) => Math.ceil(Number((rate * price * (1 - price) * 100).toFixed(6))) / 100;

const REGIME_SCORE = { TRENDING: 1, TRANSITIONAL: 0.7, RANGING: 0.5 };

function timeScore(minutesLeft, minutes) {
  const share = minutesLeft / minutes;
  if (share > 0.7) return 0.6;
  if (share > 0.5) return 0.8;
  if (share >= 0.17) return 1;
  return minutesLeft >= 2 ? 0.7 : minutesLeft >= 1 ? 0.4 : 0.2;
}

/** One number from 0 to 1. The weights are the original's. */
export function score({ edge, disagreement, spread, minutesLeft, regime, m }) {
  const parts = [
    [3, clamp(edge / 0.15)],
    [2.5, Math.max(0.3, clamp(1 - disagreement))],
    [1, clamp(1 - spread / 0.15)],
    [1, timeScore(minutesLeft, m.minutes)],
    [0.5, REGIME_SCORE[regime] ?? 0],
  ];
  return parts.reduce((sum, [w, x]) => sum + w * x, 0) / parts.reduce((sum, [w]) => sum + w, 0);
}

/** Early in a market there is time to wait for a better price, so the bar is higher. */
export function scoreNeeded(m, minutesLeft) {
  if (m.earlyWaitMinutes) return m.minScore + 0.1 * clamp((m.earlyWaitMinutes - (m.minutes - minutesLeft)) / m.earlyWaitMinutes);
  const share = minutesLeft / m.minutes;
  return m.minScore + (share > 0.7 ? 0.15 : share > 0.5 ? 0.1 : share > 0.25 ? 0.05 : 0);
}

/** The least edge worth taking. Disagreement, a quiet market and a close finish all raise it. */
export const edgeNeeded = ({ disagreement, minutesLeft, regime }, l = LIMITS) =>
  Math.min(l.maxMinEdge, l.baseEdge + 0.05 * disagreement
    + (minutesLeft < 2 ? 0.04 : minutesLeft < 5 ? 0.02 : 0)
    + (regime === "RANGING" ? 0.03 : regime === "TRANSITIONAL" ? 0.005 : 0));

/** Share of the bankroll to risk. */
export function betShare({ p, price, drawdown, vol }, s = SIZING) {
  const edge = p - price - fee(price);
  if (!(edge > 0) || !(drawdown >= 0)) return 0;
  const cut = s.drawdownSteps.find(([level]) => drawdown >= level)?.[1] ?? 1;
  const calm = vol > 80 ? 0.8 : vol < 40 ? 1.2 : 1;
  return Math.min(s.maxShare, (edge / (1 - price)) * s.shrinkage * s.fraction * cut * calm);
}

export const EMPTY_ACCOUNT = { betsToday: 0, lossToday: 0, drawdown: 0, secondsSinceSameBet: Infinity, betsOnMarket: 0 };

export function decide({ kind, market, forecast, account = EMPTY_ACCOUNT, blackouts, vpin = null, now = Date.now() }, limits = LIMITS) {
  const m = MARKETS[kind];
  const side = forecast.p >= 0.5 ? "YES" : "NO";
  const price = side === "YES" ? market.yesAsk : market.noAsk;
  const pSide = side === "YES" ? forecast.p : 1 - forecast.p;
  const paid = Math.min(0.95, price + limits.slippage);
  const c = {
    ...forecast, ...account, m, side, price, blackouts, vpin, now,
    strike: market.strike, yesAsk: market.yesAsk, noAsk: market.noAsk, spread: market.spread, depth: market.depth[side],
    quoteAgeMs: now - market.quotedAt, minutesLeft: (market.closesAt - now) / 60_000,
    mispricing: pSide - price, edge: pSide - paid, ev: pSide / paid - 1 - fee(paid),
  };
  c.score = score(c);
  c.scoreNeeded = scoreNeeded(m, c.minutesLeft);
  c.edgeNeeded = edgeNeeded(c, limits);
  const gates = runGates(c, limits);
  const allowed = gates.every((g) => g.status !== "block");
  return { allowed, side, price, pSide, gates, context: c, share: allowed ? betShare({ p: pSide, price, drawdown: account.drawdown, vol: forecast.vol }) : 0 };
}
