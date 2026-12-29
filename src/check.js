// Checks one market against every gate, prints the result and writes report/index.html.
//   node src/check.js                  the next 15-minute market, live public data
//   node src/check.js --market 1h      the next hourly market
//   node src/check.js --sample         made-up inputs, no internet needed
// It only reads public data. It has no account access and cannot place a bet.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { decide } from "./decide.js";
import { FEEDS, findMarket, loadFeeds, refreshMarket } from "./feeds.js";
import { page } from "./page.js";
import { sample } from "./sample.js";
import { MARKETS } from "./settings.js";
import { forecast } from "./signals.js";

function readBlackouts() {
  try {
    return JSON.parse(readFileSync(new URL("../blackouts.json", import.meta.url), "utf8"));
  } catch {
    return null; // the NEWS_BLACKOUT gate blocks when the calendar cannot be read
  }
}

export async function run({ kind = "15m", useSample = false } = {}) {
  if (!MARKETS[kind]) throw new Error(`unknown market "${kind}", use ${Object.keys(MARKETS).join(" or ")}`);
  let market, feeds, now;
  if (useSample) {
    ({ market, feeds, now } = sample());
  } else {
    const found = await findMarket(MARKETS[kind].series);
    feeds = await loadFeeds();
    market = await refreshMarket(found.ticker); // read the price again last, so it is fresh
    now = Date.now();
  }
  const data = Object.fromEntries(Object.entries(feeds).map(([name, f]) => [name, f.ok ? f.data : null]));
  const view = { strike: market.strike, secondsLeft: Math.max(0, (market.closesAt - now) / 1000), minutes: MARKETS[kind].minutes };
  const outlook = forecast(data, view);
  return { kind, market, feeds, now, outlook, useSample, decision: decide({ kind, market, forecast: outlook, blackouts: readBlackouts(), now }) };
}

function print({ kind, market, feeds, outlook, useSample, decision }) {
  const mark = { pass: "pass ", block: "BLOCK", skipped: "skip " };
  console.log(`${useSample ? "SAMPLE DATA. " : ""}${market.ticker} (${MARKETS[kind].label}), strike $${market.strike.toLocaleString("en-US")}\n`);
  for (const [name, f] of Object.entries(feeds)) console.log(`  ${f.ok ? "ok    " : "FAILED"} ${FEEDS[name].source.padEnd(15)} ${FEEDS[name].gives}${f.ok ? "" : ` (${f.error})`}`);
  console.log(`\nForecast: ${(outlook.p * 100).toFixed(1)}% above the strike, from ${outlook.count} signals\n`);
  for (const g of decision.gates) console.log(`  ${mark[g.status]} ${g.name.padEnd(19)} ${g.detail}`);
  const blocked = decision.gates.filter((g) => g.status === "block");
  console.log(decision.allowed
    ? `\nALLOWED: ${decision.side}, up to ${(decision.share * 100).toFixed(1)}% of the bankroll`
    : `\nNO BET: blocked by ${blocked.length} of ${decision.gates.length} gates`);
}

if (process.argv[1]?.endsWith("check.js")) {
  const args = process.argv.slice(2);
  try {
    const result = await run({ kind: args.includes("--market") ? args[args.indexOf("--market") + 1] : "15m", useSample: args.includes("--sample") });
    print(result);
    mkdirSync("report", { recursive: true });
    writeFileSync("report/index.html", page(result));
    console.log("\nOpen report/index.html to see it as a page.");
  } catch (e) {
    console.error(`Could not check the market: ${e.message}`);
    process.exitCode = 1;
  }
}
