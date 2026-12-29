import assert from "node:assert/strict";
import { test } from "node:test";
import { backtest, decide } from "../src/backtest.js";
import { checkGates, GATES } from "../src/gates.js";
import { calibrate, fitCalibration, modelWeights } from "../src/model.js";
import { random, sigmoid } from "../src/maths.js";
import { brier, calibrationError } from "../src/scoring.js";
import { simulateMarkets } from "../src/simulate.js";
import { contractsFor, edge, fee, kellyFraction } from "../src/sizing.js";

const good = { quoteAgeMs: 100, price: 0.5, p: 0.6, spread: 0.02, liquidity: 200, settled: 500, skill: 0.01, edge: 0.08, dailyLoss: 0, drawdown: 0 };

test("Brier score matches hand-worked values", () => {
  assert.equal(brier([{ p: 0.5, won: 1 }, { p: 0.5, won: 0 }]), 0.25);
  assert.ok(Math.abs(brier([{ p: 0.8, won: 1 }, { p: 0.8, won: 0 }]) - 0.34) < 1e-12);
});

test("fees round up to the cent", () => {
  assert.equal(fee(0.5, 1), 0.02);
  assert.equal(fee(0.5, 100), 1.75);
});

test("no bet without an edge after fees", () => {
  assert.equal(kellyFraction(0.5, 0.5), 0);
  assert.equal(kellyFraction(0.51, 0.5), 0); // the fee eats this one
  assert.ok(edge(0.51, 0.5) < 0);
  assert.ok(kellyFraction(0.6, 0.5) > 0);
});

test("bet size respects the cap and bad input", () => {
  const n = contractsFor({ p: 0.99, price: 0.5, bankroll: 1000 });
  assert.ok(n * 0.5175 <= 20);
  assert.equal(contractsFor({ p: NaN, price: 0.5, bankroll: 1000 }), 0);
  assert.equal(contractsFor({ p: 0.9, price: 0.5, bankroll: -5 }), 0);
});

test("all gates pass on a healthy market", () => assert.deepEqual(checkGates(good), { ok: true, failed: [] }));

test("missing or broken data always blocks", () => {
  for (const key of Object.keys(good)) {
    for (const bad of [undefined, null, NaN, "0.5", Infinity, -Infinity]) {
      assert.equal(checkGates({ ...good, [key]: bad }).ok, false, `${key} = ${bad}`);
    }
  }
  assert.equal(checkGates({}).failed.length, Object.keys(GATES).length);
});

test("a gate that crashes counts as no", () => {
  const gates = { broken: () => { throw new Error("boom"); } };
  assert.deepEqual(checkGates(good, {}, gates), { ok: false, failed: ["broken"] });
});

test("the better model gets more weight", () => {
  const history = Array.from({ length: 100 }, (_, i) => ({ won: i % 2, models: { sharp: i % 2 ? 0.9 : 0.1, blunt: 0.5 } }));
  const w = modelWeights(history, ["sharp", "blunt"]);
  assert.ok(w.sharp > 0.9);
  assert.ok(Math.abs(w.sharp + w.blunt - 1) < 1e-12);
});

test("calibration repairs an overconfident model and never flips it", () => {
  const { uniform, normal } = random(1);
  const make = () => Array.from({ length: 4000 }, () => { const x = normal(); return { p: sigmoid(2 * x), won: uniform() < sigmoid(x) ? 1 : 0 }; });
  const map = fitCalibration(make());
  const fresh = make();
  const after = fresh.map((r) => ({ ...r, p: calibrate(r.p, map) }));
  assert.ok(Math.abs(map.a - 0.5) < 0.1);
  assert.ok(calibrationError(after) < calibrationError(fresh) / 2);
  const backwards = make().map((r) => ({ p: r.p, won: 1 - r.won }));
  assert.ok(fitCalibration(backwards).a >= 0);
});

test("later results cannot change earlier decisions", () => {
  const markets = simulateMarkets({ count: 800, seed: 3 });
  const altered = markets.map((m) => (m.id < 500 ? m : { ...m, won: 1 - m.won }));
  const before = (ms) => backtest(ms).rows.slice(0, 501).map((r) => r.decision);
  assert.deepEqual(before(altered), before(markets));
});

test("replaying a decision gives the same answer", () => {
  const market = simulateMarkets({ count: 1 })[0];
  const input = { market, p: 0.7, settled: 500, skill: 0.01, bankroll: 1000, dailyLoss: 0, drawdown: 0 };
  assert.deepEqual(decide(input), decide(structuredClone(input)));
});

test("betting stops once the drawdown limit is reached", () => {
  const { rows } = backtest(simulateMarkets({ seed: 7 }));
  const stopped = rows.findIndex((r) => r.decision.failed.includes("drawdown limit"));
  assert.ok(stopped > 0);
  assert.ok(rows.slice(stopped).every((r) => !r.decision.bet));
});
