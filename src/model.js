// Combine several models into one probability, then correct it for over or under confidence.
// Both steps learn only from markets that have already settled.
import { logit, sigmoid } from "./maths.js";
import { brier } from "./scoring.js";

/** Better recent Brier score, more weight. With too little history every model counts equally. */
export function modelWeights(history, names, minHistory = 50) {
  if (history.length < minHistory) return Object.fromEntries(names.map((n) => [n, 1 / names.length]));
  const raw = names.map((n) => 1 / (brier(history.map((h) => ({ p: h.models[n], won: h.won }))) + 0.01) ** 2);
  const total = raw.reduce((a, b) => a + b, 0);
  return Object.fromEntries(names.map((n, i) => [n, raw[i] / total]));
}

/** Weighted average in log-odds, so a confident model is not flattened the way a plain average would. */
export function combine(models, weights) {
  return sigmoid(Object.entries(weights).reduce((sum, [name, w]) => sum + w * logit(models[name]), 0));
}

/**
 * Fit p' = sigmoid(a * logit(p) + b) on settled markets.
 * It is pulled towards "change nothing", and a cannot go negative: a bad run of luck
 * must not turn the model upside down.
 */
export function fitCalibration(records, { minHistory = 100, pull = 10, steps = 25 } = {}) {
  let a = 1;
  let b = 0;
  if (records.length < minHistory) return { a, b };
  const xs = records.map((r) => logit(r.p));
  for (let i = 0; i < steps; i++) {
    let ga = pull * (a - 1), gb = pull * b, haa = pull, hab = 0, hbb = pull;
    xs.forEach((x, j) => {
      const q = sigmoid(a * x + b);
      const w = q * (1 - q);
      ga += (q - records[j].won) * x;
      gb += q - records[j].won;
      haa += w * x * x;
      hab += w * x;
      hbb += w;
    });
    const det = haa * hbb - hab * hab;
    a = Math.max(0, a - (hbb * ga - hab * gb) / det);
    b -= (haa * gb - hab * ga) / det;
  }
  return { a, b };
}

export const calibrate = (p, { a, b }) => sigmoid(a * logit(p) + b);
