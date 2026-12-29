// How good is a set of probabilities? Each record is { p, won } with won = 1 or 0.
import { mean } from "./maths.js";

/** Average squared error. 0 is perfect, 0.25 is what always saying 50% scores. */
export const brier = (records) => mean(records.map(({ p, won }) => (p - won) ** 2));

/** Group forecasts by how confident they were, then compare with how often they came true. */
export function reliability(records, bins = 10) {
  const groups = Array.from({ length: bins }, () => []);
  for (const r of records) groups[Math.min(bins - 1, Math.floor(r.p * bins))].push(r);
  return groups
    .filter((g) => g.length)
    .map((g) => ({ said: mean(g.map((r) => r.p)), happened: mean(g.map((r) => r.won)), count: g.length }));
}

/** Average gap between what was said and what happened, weighted by group size. */
export function calibrationError(records, bins = 10) {
  return reliability(records, bins).reduce((sum, g) => sum + (g.count / records.length) * Math.abs(g.said - g.happened), 0);
}
