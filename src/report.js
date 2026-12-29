// A single web page with no outside files. Follows the reader's light or dark setting.
import { brier, calibrationError, reliability } from "./scoring.js";

const CSS = `
:root{color-scheme:light dark;--bg:light-dark(#fff,#191919);--ink:light-dark(#191919,#efefef);--soft:light-dark(#666,#9c9c9c);--line:light-dark(#e2e2e2,#383838);--one:light-dark(#257de0,#338ced);--two:light-dark(#f47230,#e76624)}
body{font:15px/1.5 system-ui,sans-serif;background:var(--bg);color:var(--ink);max-width:1040px;margin:0 auto;padding:28px}
h1{font-size:24px;margin:0}h2{font-size:16px;margin:0 0 4px}p{color:var(--soft);margin:4px 0 14px}
.row{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:36px;margin:24px 0}
table{border-collapse:collapse;width:100%}th,td{text-align:right;padding:7px 10px;border-bottom:1px solid var(--line)}
th{color:var(--soft);font-weight:500}th:first-child,td:first-child{text-align:left;padding-left:0}
svg{width:100%;height:auto}text{fill:var(--soft);font-size:12px}.ink{fill:var(--ink)}.grid{stroke:var(--line)}
.key i{display:inline-block;width:10px;height:10px;border-radius:50%;margin:0 6px 0 14px}.key i:first-child{margin-left:0}`;

function calibrationChart(scores) {
  const X = (v) => 46 + v * 360, Y = (v) => 366 - v * 350;
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const line = (records, colour, name) => {
    const g = reliability(records);
    return `<path d="M${g.map((d) => `${X(d.said).toFixed(1)},${Y(d.happened).toFixed(1)}`).join("L")}" fill="none" stroke="${colour}" stroke-width="2"/>` +
      g.map((d) => `<circle cx="${X(d.said).toFixed(1)}" cy="${Y(d.happened).toFixed(1)}" r="5" fill="${colour}" stroke="var(--bg)" stroke-width="2"><title>${name}: said ${(d.said * 100).toFixed(0)}%, happened ${(d.happened * 100).toFixed(0)}% of ${d.count}</title></circle>`).join("");
  };
  return `<svg viewBox="0 0 430 410" role="img" aria-label="Forecast probability against how often it came true">
${ticks.map((t) => `<line class="grid" x1="46" x2="406" y1="${Y(t)}" y2="${Y(t)}"/><text x="38" y="${Y(t) + 4}" text-anchor="end">${t * 100}%</text><text x="${X(t)}" y="384" text-anchor="middle">${t * 100}%</text>`).join("")}
<line x1="46" y1="366" x2="406" y2="16" stroke="var(--soft)" stroke-dasharray="4 4"/>
<text x="226" y="404" text-anchor="middle">What the model said</text><text x="50" y="12">How often it happened</text>
${line(scores.raw, "var(--two)", "Before")}${line(scores.calibrated, "var(--one)", "After")}</svg>
<div class="key"><i style="background:var(--two)"></i>Before correction<i style="background:var(--one)"></i>After correction</div>`;
}

function gateChart(blocked) {
  const rows = Object.entries(blocked).sort((a, b) => b[1] - a[1]);
  const max = rows[0]?.[1] ?? 1;
  return `<svg viewBox="0 0 460 ${rows.length * 38}" role="img" aria-label="How often each safety gate said no">` +
    rows.map(([name, n], i) => `<text class="ink" x="0" y="${i * 38 + 21}">${name}</text><rect x="190" y="${i * 38 + 8}" width="${Math.max(2, (n / max) * 215).toFixed(1)}" height="18" rx="4" fill="var(--one)"><title>${name}: ${n}</title></rect><text x="${(198 + (n / max) * 215).toFixed(1)}" y="${i * 38 + 21}">${n.toLocaleString("en-US")}</text>`).join("") + "</svg>";
}

export function page({ summary, example, runs }) {
  const score = (name, key) => `<tr><td>${name}</td><td>${brier(example.scores[key]).toFixed(3)}</td><td>${(calibrationError(example.scores[key]) * 100).toFixed(1)}%</td></tr>`;
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Quant-Kalshi report</title><style>${CSS}</style>
<h1>Is this model good enough to bet with?</h1><p>Simulated markets, not real trades or results.</p>
<h2>What the skill gate changes</h2><p>${runs} runs per row, 3,000 markets each, starting with $1,000.</p>
<table><tr><th>Market</th><th>Skill gate</th><th>Typical bets</th><th>Typical end</th><th>Runs that lost money</th></tr>
${summary.map((s) => `<tr><td>${s.label}</td><td>${s.gate}</td><td>${s.bets}</td><td>$${Math.round(s.end).toLocaleString("en-US")}</td><td>${s.lost} of ${runs}</td></tr>`).join("")}</table>
<div class="row"><section><h2>Does 70% mean 70%?</h2><p>One run. The dashed line is a perfectly honest model.</p>${calibrationChart(example.scores)}</section>
<section><h2>Why bets were refused</h2><p>Same run. One market can fail several gates.</p>${gateChart(example.blocked)}
<table style="margin-top:14px"><tr><th>Lower is better</th><th>Brier score</th><th>Average gap</th></tr>${score("Model before", "raw")}${score("Model after", "calibrated")}${score("Market price", "market")}</table></section></div></html>
`;
}
