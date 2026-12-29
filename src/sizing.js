// What a contract costs, what it is worth, and how much to put on it.
// A contract costs between $0 and $1 and pays $1 if you are right.

/** Kalshi's published general taker fee, rounded up to the cent. Check their current schedule before relying on it. */
export const fee = (price, contracts, rate = 0.07) =>
  Math.ceil(Number((rate * contracts * price * (1 - price) * 100).toFixed(6))) / 100;

/** Expected profit per contract after the fee, before rounding. */
export const edge = (p, price, rate = 0.07) => p - price - rate * price * (1 - price);

/** Kelly bet for a yes/no contract, cut to a fraction because p is only an estimate. */
export function kellyFraction(p, price, { fraction = 0.25, rate = 0.07 } = {}) {
  const cost = price + rate * price * (1 - price);
  if (!(p > cost) || !(cost < 1)) return 0;
  return fraction * ((p - cost) / (1 - cost));
}

/** Whole contracts, never above the cap, never more than the money there is. */
export function contractsFor({ p, price, bankroll, fraction = 0.25, maxShare = 0.02 }) {
  const share = Math.min(kellyFraction(p, price, { fraction }), maxShare);
  const count = Math.floor((bankroll * share) / (price + 0.07 * price * (1 - price)));
  return Number.isFinite(count) && count > 0 ? count : 0;
}
