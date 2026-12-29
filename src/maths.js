export const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
export const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
export const sigmoid = (x) => 1 / (1 + Math.exp(-x));
export const logit = (p) => Math.log(p / (1 - p));

/** Straight-line fit through evenly spaced values: change per step, and how well the line fits (0 to 1). */
export function trend(ys) {
  const mx = (ys.length - 1) / 2, my = mean(ys);
  let sxy = 0, sxx = 0, syy = 0;
  ys.forEach((y, x) => { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; });
  return { slope: sxx ? sxy / sxx : 0, fit: sxx && syy ? sxy ** 2 / (sxx * syy) : 0 };
}

/** Typical price move per square root of a second, from one-minute closes. */
export function volPerSecond(closes) {
  const moves = closes.slice(1).map((c, i) => c - closes[i]);
  return Math.sqrt(mean(moves.map((m) => m * m)) / 60);
}
