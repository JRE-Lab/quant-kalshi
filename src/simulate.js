// Made-up markets with a known true probability, so we can tell skill from luck.
// Nothing here is real market data.
import { clamp, random, sigmoid } from "./maths.js";

/**
 * @param marketNoise how far prices drift from the truth. High = beatable, low = efficient.
 * @param modelNoise  how far the models drift from the truth.
 */
export function simulateMarkets({ count = 3000, seed = 7, marketNoise = 0.5, modelNoise = 0.35, perDay = 96 } = {}) {
  const { uniform, normal } = random(seed);
  return Array.from({ length: count }, (_, i) => {
    const x = 1.1 * normal(); // the truth, in log-odds
    const mid = clamp(sigmoid(x + marketNoise * normal()), 0.02, 0.98);
    const spread = 0.01 + 0.05 * uniform() ** 2 + (uniform() < 0.05 ? 0.08 : 0);
    return {
      id: i,
      day: Math.floor(i / perDay),
      yesAsk: clamp(mid + spread / 2, 0.01, 0.99),
      noAsk: clamp(1 - mid + spread / 2, 0.01, 0.99),
      spread,
      liquidity: Math.round(20 + 500 * uniform()),
      quoteAgeMs: uniform() < 0.04 ? 60_000 : Math.round(1500 * uniform()), // some feeds stall
      models: {
        steady: sigmoid(x + modelNoise * normal()),
        overconfident: sigmoid(1.8 * x + modelNoise * normal()),
        noisy: sigmoid(x + 3 * modelNoise * normal()),
      },
      won: uniform() < sigmoid(x) ? 1 : 0,
    };
  });
}
