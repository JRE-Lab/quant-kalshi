// Safety checks. Every one must say yes, and anything missing, broken or not a number counts as no.
export const LIMITS = {
  maxQuoteAgeMs: 5_000,
  maxSpread: 0.06,
  minLiquidity: 50,
  minEdge: 0.03,
  minPrice: 0.05,
  maxPrice: 0.95,
  minSettled: 200,
  minSkill: 0.002,
  maxDailyLoss: 0.05,
  maxDrawdown: 0.15,
};

const between = (x, lo, hi) => Number.isFinite(x) && x >= lo && x <= hi;

export const GATES = {
  "quote is fresh": (c, l) => between(c.quoteAgeMs, 0, l.maxQuoteAgeMs),
  "price is sensible": (c, l) => between(c.price, l.minPrice, l.maxPrice),
  "probability is valid": (c) => between(c.p, 0, 1),
  "spread is tight": (c, l) => between(c.spread, 0, l.maxSpread),
  "enough on offer": (c, l) => between(c.liquidity, l.minLiquidity, Number.MAX_SAFE_INTEGER),
  "enough settled markets": (c, l) => between(c.settled, l.minSettled, Number.MAX_SAFE_INTEGER),
  "model beats the market price": (c, l) => between(c.skill, l.minSkill, 1),
  "edge covers costs": (c, l) => between(c.edge, l.minEdge, 1),
  "daily loss limit": (c, l) => between(c.dailyLoss, 0, l.maxDailyLoss),
  "drawdown limit": (c, l) => between(c.drawdown, 0, l.maxDrawdown),
};

/** Returns every gate that said no, not just the first, so the reasons can be counted. */
export function checkGates(context, limits = LIMITS, gates = GATES) {
  const failed = [];
  for (const [name, test] of Object.entries(gates)) {
    let ok = false;
    try {
      ok = test(context, limits) === true;
    } catch {
      ok = false;
    }
    if (!ok) failed.push(name);
  }
  return { ok: failed.length === 0, failed };
}
