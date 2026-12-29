// Small shared helpers. Probabilities are kept away from 0 and 1 so logs stay finite.
export const clamp = (p, lo = 0.001, hi = 0.999) => Math.min(hi, Math.max(lo, p));
export const logit = (p) => Math.log(clamp(p) / (1 - clamp(p)));
export const sigmoid = (x) => 1 / (1 + Math.exp(-x));
export const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

/** Repeatable random numbers (mulberry32), so every run of a seed gives the same result. */
export function random(seed) {
  let s = seed >>> 0;
  const uniform = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform());
  return { uniform, normal };
}
