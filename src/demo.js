// Runs the simulation and writes report/index.html.
import { mkdirSync, writeFileSync } from "node:fs";
import { backtest } from "./backtest.js";
import { LIMITS } from "./gates.js";
import { page } from "./report.js";
import { simulateMarkets } from "./simulate.js";

const RUNS = 100;
const MARKETS = {
  beatable: { label: "Prices are sloppy, so the model has an edge", marketNoise: 0.5 },
  efficient: { label: "Prices are sharp, so the model has no edge", marketNoise: 0.05 },
};
const noSkillGate = { ...LIMITS, minSkill: -1 };
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

const summary = Object.values(MARKETS).flatMap(({ label, marketNoise }) =>
  [["on", LIMITS], ["off", noSkillGate]].map(([gate, limits]) => {
    const runs = Array.from({ length: RUNS }, (_, i) => backtest(simulateMarkets({ seed: i + 1, marketNoise }), { limits }));
    return {
      label, gate,
      bets: median(runs.map((r) => r.bets)),
      end: median(runs.map((r) => r.end)),
      lost: runs.filter((r) => r.end < r.start).length,
      worst: Math.max(...runs.map((r) => r.worstDrawdown)),
    };
  })
);
const example = backtest(simulateMarkets({ seed: 7, marketNoise: MARKETS.beatable.marketNoise }));

console.log(`Simulated data. ${RUNS} runs of 3,000 markets each, starting with $1,000.\n`);
console.table(summary.map((s) => ({
  Market: s.label, "Skill gate": s.gate, "Typical bets": s.bets, "Typical end": `$${s.end.toFixed(0)}`,
  "Runs that lost money": `${s.lost} of ${RUNS}`, "Worst drawdown": `${(s.worst * 100).toFixed(0)}%`,
})));
mkdirSync("report", { recursive: true });
writeFileSync("report/index.html", page({ summary, example, runs: RUNS }));
console.log("Open report/index.html to see the charts.");
