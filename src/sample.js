// Made-up inputs for one calm market where every gate passes. Used by the demo and the tests.
export function sample() {
  const now = Date.UTC(2027, 0, 5, 15, 9, 0);
  const strike = 50_000;
  const candles = Array.from({ length: 60 }, (_, i) => 50_060 + (i % 2 ? 15 : -15));
  const ok = (data) => ({ ok: true, data });
  return {
    now,
    market: { ticker: "SAMPLE-15M", strike, closesAt: now + 6 * 60_000, yesAsk: 0.7, noAsk: 0.31, spread: 0.01, depth: { YES: 400, NO: 350 }, quotedAt: now - 300 },
    feeds: {
      candles: ok(candles), trades: ok({ last: 50_062, average60: 50_060 }), book: ok({ imbalance: 0.3 }),
      dvol: ok({ now: 45, change1h: 0.2 }), funding: ok({ rate: 0.00003 }), fearGreed: ok({ value: 50 }),
    },
  };
}
