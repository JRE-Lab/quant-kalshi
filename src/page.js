// Draws the result as one plain HTML page.
import { FEEDS } from "./feeds.js";
import { MARKETS } from "./settings.js";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const LABEL = { pass: "✓ Pass", block: "✕ Block", skipped: "– Skipped" };

export function page({ kind, market, feeds, outlook, useSample, now, decision }) {
  const { gates, allowed, side } = decision;
  const blocked = gates.filter((g) => g.status === "block").length;
  const groups = [...new Set(gates.map((g) => g.group))];
  const group = (name) => `<section><h2>${name}</h2>${gates.filter((g) => g.group === name).map((g) => `
<div class="gate ${g.status}"><b>${LABEL[g.status]}</b><div><strong>${g.name}</strong><em>${esc(g.detail)}</em><span>${esc(g.why)}</span></div></div>`).join("")}</section>`;
  const columns = [groups.slice(0, 2), groups.slice(2, 4), groups.slice(4)];
  return `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Gate check</title><style>
*{box-sizing:border-box}body{margin:0;background:#f5f6f8;color:#1b2430;font:14px/1.4 "Segoe UI",system-ui,sans-serif}main{max-width:1320px;margin:auto;padding:28px}
h1{font-size:26px;margin:0}header p{margin:4px 0 18px;color:#556172}h2{font-size:14px;margin:0 0 4px;color:#556172}
.top{display:grid;grid-template-columns:1.1fr 1fr 1fr;gap:16px;margin-bottom:16px}.cols{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;align-items:start}.col{display:grid;gap:16px}
section{background:#fff;border:1px solid #dce1e8;border-radius:10px;padding:14px 16px}.big{font-size:30px;font-weight:650;margin:2px 0}.muted{color:#556172;margin:0}
.gate{display:grid;grid-template-columns:74px 1fr;gap:8px;padding:5px 0;border-top:1px solid #edf0f4;align-items:baseline}.gate b{font-size:13px;color:#19703f}.block b{color:#b3261e}.skipped b{color:#556172}
.gate div{display:flex;flex-wrap:wrap;justify-content:space-between;column-gap:10px}.gate strong,.gate em{font-size:12.5px}.gate span{width:100%;color:#556172;font-size:12.5px}.gate em{font-style:normal;font-variant-numeric:tabular-nums}
ul{list-style:none;margin:0;padding:0}li{display:flex;justify-content:space-between;gap:12px;padding:2px 0}.bad{color:#b3261e}
@media(max-width:900px){.top,.cols{grid-template-columns:1fr}}</style><main>
<header><h1>Gate check: ${esc(MARKETS[kind].label)}</h1><p>${useSample ? "Sample data" : "Live public data"} · ${esc(market.ticker)} · ${new Date(now).toISOString().slice(0, 16).replace("T", " ")} UTC</p></header>
<div class="top"><section><h2>Decision</h2><p class="big">${allowed ? `Allowed: ${side}` : "No bet"}</p><p class="muted">${allowed ? "Every gate passed" : `Blocked by ${blocked} of ${gates.length} gates`}</p><br><p class="muted">Bitcoin $${outlook.spot.toLocaleString("en-US")} · strike $${market.strike.toLocaleString("en-US")}<br>Model ${(outlook.p * 100).toFixed(0)}% YES · market asks ${(market.yesAsk * 100).toFixed(0)}c YES, ${(market.noAsk * 100).toFixed(0)}c NO</p></section>
<section><h2>Data sources</h2><ul><li><span>Kalshi: market and prices</span><b>✓</b></li>${Object.entries(feeds).map(([k, f]) => `<li><span>${esc(FEEDS[k].source)}: ${esc(FEEDS[k].gives)}</span><b${f.ok ? ">✓" : ' class="bad">✕ failed'}</b></li>`).join("")}</ul></section>
<section><h2>Signals (chance of YES)</h2><ul>${outlook.votes.map((v) => `<li><span>${esc(v.name)}</span><b>${(v.p * 100).toFixed(0)}%</b></li>`).join("")}</ul></section></div>
<div class="cols">${columns.map((c) => `<div class="col">${c.map(group).join("")}</div>`).join("")}</div></main></html>`;
}
