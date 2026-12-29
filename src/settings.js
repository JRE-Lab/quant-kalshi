// The limits each gate uses, per market length. These are the values from the original system's
// last settings, except where docs/gates.md says otherwise.
export const MARKETS = {
  "15m": {
    label: "15-minute market", series: "KXBTC15M", minutes: 15,
    minScore: 0.7, earlyWaitMinutes: 4, minPrice: 0.65, maxPrice: 0.9, maxSpread: 0.05, maxDisagreement: 0.15,
    lastMinutes: 0.5, maxDailyLoss: 60, onePerMarket: true,
  },
  "1h": {
    label: "hourly market", series: "KXBTCD", minutes: 60,
    minScore: 0.65, minPrice: 0.3, maxPrice: 0.65, maxSpread: 0.1, maxDisagreement: 0.2,
    lastMinutes: 5, maxDailyLoss: 80, onePerMarket: false,
  },
};

export const LIMITS = {
  maxQuoteAgeMs: 2_000, minDepth: 20, wideSpreadEdge: 0.07, strikeSigmas: 0.5, extremeVol: 80,
  minSignals: 3, disagreementBase: 0.1, disagreementSlope: 0.2, disagreementCap: 0.22, minConviction: 0.2,
  baseEdge: 0.04, maxMinEdge: 0.06, maxEdge: { YES: 0.135, NO: 0.15 }, deadZone: [0.1, 0.25],
  minMispricing: 0.1, minWorstCase: 0, slippage: 0.03, feeRate: 0.07, contrarianPrice: 0.5, contrarianEdge: 0.1,
  maxVpin: 0.75, maxDailyBets: 20, maxDrawdown: 0.35, repeatSeconds: 180,
};

// Bet size: Kelly, shrunk because the probability is only an estimate, then cut again in a drawdown.
export const SIZING = {
  shrinkage: 0.5, fraction: 0.5, maxShare: 0.05,
  drawdownSteps: [[0.35, 0], [0.25, 0.25], [0.15, 0.5], [0.1, 0.75]],
};
