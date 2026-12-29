// Walk forward through the markets in order. Each decision uses only markets that settled earlier.
import { calibrate, combine, fitCalibration, modelWeights } from "./model.js";
import { checkGates, LIMITS } from "./gates.js";
import { brier } from "./scoring.js";
import { contractsFor, edge, fee } from "./sizing.js";

/** Pure decision: the same input always gives the same answer. No side effects, no order placing. */
export function decide({ market, p, settled, skill, bankroll, dailyLoss, drawdown }, limits = LIMITS) {
  const sides = [
    { side: "yes", p, price: market.yesAsk },
    { side: "no", p: 1 - p, price: market.noAsk },
  ].map((s) => ({ ...s, edge: edge(s.p, s.price) }));
  const best = sides[1].edge > sides[0].edge ? sides[1] : sides[0];
  const { spread, liquidity, quoteAgeMs } = market;
  const gates = checkGates({ ...best, spread, liquidity, quoteAgeMs, settled, skill, dailyLoss, drawdown }, limits);
  const wanted = gates.ok ? contractsFor({ p: best.p, price: best.price, bankroll }) : 0;
  const contracts = Math.min(wanted, liquidity || 0);
  return { bet: contracts > 0, side: best.side, price: best.price, edge: best.edge, contracts, failed: gates.failed };
}

export function backtest(markets, { bankroll = 1000, window = 500, refitEvery = 25, limits = LIMITS } = {}) {
  const names = Object.keys(markets[0].models);
  const start = bankroll;
  let peak = bankroll, dayStart = bankroll, day = -1, worst = 0;
  let weights = modelWeights([], names), map = { a: 1, b: 0 }, skill = NaN;
  const rows = [], blocked = {};

  markets.forEach((market, i) => {
    if (i % refitEvery === 0) {
      const past = rows.slice(-window);
      weights = modelWeights(past.map((r) => r.market).map((m) => ({ models: m.models, won: m.won })), names);
      map = fitCalibration(past.map((r) => ({ p: r.raw, won: r.market.won })));
      // Skill is judged on probabilities as they were issued at the time, never re-computed afterwards.
      skill = past.length ? brier(past.map((r) => ({ p: r.marketP, won: r.market.won }))) - brier(past.map((r) => ({ p: r.p, won: r.market.won }))) : NaN;
    }
    if (market.day !== day) [day, dayStart] = [market.day, bankroll];
    const raw = combine(market.models, weights);
    const p = calibrate(raw, map);
    const marketP = (market.yesAsk + 1 - market.noAsk) / 2;
    const decision = decide({
      market, p, settled: rows.length, skill, bankroll,
      dailyLoss: Math.max(0, (dayStart - bankroll) / dayStart),
      drawdown: (peak - bankroll) / peak,
    }, limits);
    let profit = 0;
    if (decision.bet) {
      const right = decision.side === "yes" ? market.won : 1 - market.won;
      profit = decision.contracts * (right - decision.price) - fee(decision.price, decision.contracts);
    }
    for (const name of decision.failed) blocked[name] = (blocked[name] ?? 0) + 1;
    bankroll += profit;
    peak = Math.max(peak, bankroll);
    worst = Math.max(worst, (peak - bankroll) / peak);
    rows.push({ market, raw, p, marketP, decision, profit, bankroll });
  });

  const scored = rows.slice(limits.minSettled);
  const as = (key) => scored.map((r) => ({ p: r[key], won: r.market.won }));
  return {
    rows, blocked, start, end: bankroll, worstDrawdown: worst,
    bets: rows.filter((r) => r.decision.bet).length,
    scores: { raw: as("raw"), calibrated: as("p"), market: as("marketP") },
  };
}
