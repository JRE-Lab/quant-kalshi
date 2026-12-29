import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { betShare, decide, EMPTY_ACCOUNT, fee, scoreNeeded } from "../src/decide.js";
import { FEEDS, findMarket, loadFeeds, readMarket } from "../src/feeds.js";
import { GATES, runGates } from "../src/gates.js";
import { page } from "../src/page.js";
import { sample } from "../src/sample.js";
import { LIMITS, MARKETS } from "../src/settings.js";
import { combine, forecast, regime } from "../src/signals.js";

function good() {
  const { market, feeds, now } = sample();
  const data = Object.fromEntries(Object.entries(feeds).map(([k, f]) => [k, f.data]));
  return { kind: "15m", market, now, blackouts: [], forecast: forecast(data, { strike: market.strike, secondsLeft: 360, minutes: 15 }) };
}
const context = () => ({ ...decide(good()).context, vpin: [0.2, 0.2] });
const blockedBy = (changes) => runGates({ ...context(), ...changes }, LIMITS).filter((g) => g.status === "block").map((g) => g.name);

test("the sample market passes every gate", () => {
  const d = decide(good());
  assert.deepEqual(d.gates.filter((g) => g.status === "block"), []);
  assert.equal(d.allowed, true);
  assert.equal(d.side, "YES");
  assert.ok(d.share > 0 && d.share <= 0.05);
});

const BLOCKS = {
  NO_QUOTE: { noAsk: 1 }, STALE_QUOTE: { quoteAgeMs: 2_001 }, SPREAD: { spread: 0.051, edge: 0.069 }, DEPTH: { depth: 19 },
  STRIKE_DISTANCE: { spot: 50_001 }, PRICE_FLOOR: { price: 0.64 }, PRICE_CEILING: { price: 0.91 }, CONTRARIAN_YES: { price: 0.49, edge: 0.1 },
  ENSEMBLE_SIZE: { count: 2 }, DISAGREEMENT: { disagreement: 0.25 }, CONVICTION: { p: 0.69 }, SCORE: { score: 0.69 },
  MISPRICING: { mispricing: 0.099 }, EDGE_MIN: { edge: 0.059 }, EDGE_CAP: { edge: 0.135 }, EDGE_DEAD_ZONE: { edge: 0.1 },
  EV_AFTER_FEES: { ev: 0 }, WORST_CASE: { ev: 0.01, spread: 0.02 }, TRENDING: { regime: "TRENDING" }, TRANSITIONAL: { regime: "TRANSITIONAL" },
  EXTREME_VOLATILITY: { vol: 80 }, TOXIC_FLOW: { vpin: [0.8, 0.8] }, NEWS_BLACKOUT: { blackouts: [{ from: "2027-01-05T15:00:00Z", to: "2027-01-05T15:30:00Z" }] },
  TIME_LEFT: { minutesLeft: 0.4 }, LATE_ENTRY: { minutesLeft: 1.5, edge: 0.049 }, DAILY_BETS: { betsToday: 20 }, DAILY_LOSS: { lossToday: 60 },
  DRAWDOWN_HALT: { drawdown: 0.35 }, REPEAT_BET: { secondsSinceSameBet: 179 }, ONE_PER_MARKET: { betsOnMarket: 1 },
};

test("every gate can block, and has a case here that proves it", () => {
  assert.deepEqual(blockedBy({}), []);
  assert.deepEqual(Object.keys(BLOCKS), GATES.map((g) => g.name));
  for (const [name, changes] of Object.entries(BLOCKS)) assert.ok(blockedBy(changes).includes(name), `${name} did not block`);
});

test("one failed gate is enough to refuse the bet", () => {
  const d = decide({ ...good(), account: { ...EMPTY_ACCOUNT, betsToday: 20 } });
  assert.equal(d.allowed, false);
  assert.equal(d.share, 0);
});

test("missing or broken values always block", () => {
  const fields = Object.keys(context()).filter((k) => typeof context()[k] === "number" && k !== "pSide");
  assert.ok(fields.length > 20);
  for (const field of fields) for (const bad of [null, undefined, NaN, "0.5", true]) {
    assert.ok(blockedBy({ [field]: bad }).length > 0, `${field}=${bad} was accepted`);
  }
  for (const bad of [null, undefined, "UNKNOWN"]) assert.ok(blockedBy({ regime: bad }).length > 0);
  for (const bad of [null, undefined, "none", [{}], [null]]) assert.ok(blockedBy({ blackouts: bad }).includes("NEWS_BLACKOUT"), `calendar ${JSON.stringify(bad)}`);
  assert.ok(blockedBy({ vpin: [0.2, NaN] }).includes("TOXIC_FLOW"));
});

test("only a gate that needs a paid feed can be skipped", () => {
  const skipped = decide(good()).gates.filter((g) => g.status === "skipped").map((g) => g.name);
  assert.deepEqual(skipped, ["TOXIC_FLOW"]);
});

test("losing the price, trade or volatility feed refuses the bet", () => {
  const { market, feeds, now } = sample();
  const none = Object.fromEntries(Object.keys(feeds).map((k) => [k, null]));
  const view = { strike: market.strike, secondsLeft: 360, minutes: 15 };
  assert.equal(decide({ kind: "15m", market, now, blackouts: [], forecast: forecast(none, view) }).allowed, false);
  for (const lost of ["trades", "candles", "dvol"]) {
    const data = Object.fromEntries(Object.entries(feeds).map(([k, f]) => [k, k === lost ? null : f.data]));
    assert.equal(decide({ kind: "15m", market, now, blackouts: [], forecast: forecast(data, view) }).allowed, false, lost);
  }
});

test("a failing feed is reported and does not stop the others", async () => {
  const get = async (url) => {
    if (url.includes("okx")) throw new Error("offline");
    if (url.includes("alternative")) return { ok: true, json: async () => ({ data: [{ value: null }] }) };
    if (url.includes("deribit")) return { ok: true, json: async () => ({ result: { data: [[0, 1, 1, 1, 40], [1, 1, 1, 1, 42]] } }) };
    return { ok: false, status: 503 };
  };
  const feeds = await loadFeeds(get);
  assert.deepEqual(Object.keys(feeds), Object.keys(FEEDS));
  assert.deepEqual(feeds.dvol, { ok: true, data: { now: 42, change1h: 2 } });
  assert.equal(feeds.funding.error, "offline");
  assert.equal(feeds.candles.error, "HTTP 503");
  assert.equal(feeds.fearGreed.ok, false, "a missing value must not be read as zero");
});

const raw = (over) => ({ ticker: "T", floor_strike: 50_000, close_time: new Date(Date.now() + 600_000).toISOString(), yes_ask_dollars: "0.6000", yes_bid_dollars: "0.5900", no_ask_dollars: "0.4100", yes_ask_size_fp: "30.00", yes_bid_size_fp: "40.00", ...over });

test("Kalshi markets are read correctly", async () => {
  const m = readMarket(raw());
  assert.ok(Math.abs(m.spread - 0.01) < 1e-9);
  assert.deepEqual(m.depth, { YES: 30, NO: 40 });
  assert.throws(() => readMarket(raw({ yes_ask_dollars: undefined })));
  const markets = [raw({ ticker: "far", yes_ask_dollars: "0.95" }), raw({ ticker: "near", yes_ask_dollars: "0.52" }), raw({ ticker: "old", close_time: "2020-01-01T00:00:00Z" })];
  markets[0].close_time = markets[1].close_time;
  const get = async () => ({ ok: true, json: async () => ({ markets }) });
  assert.equal((await findMarket("X", get)).ticker, "near");
});

test("signals combine by weight and confidence", () => {
  assert.equal(combine([]).disagreement, 1);
  const { p, disagreement } = combine([{ p: 0.8, weight: 1, confidence: 1 }, { p: 0.2, weight: 1, confidence: 1 }]);
  assert.ok(Math.abs(p - 0.5) < 1e-9 && Math.abs(disagreement - 0.3) < 1e-9);
  assert.ok(combine([{ p: 0.8, weight: 3, confidence: 1 }, { p: 0.2, weight: 1, confidence: 1 }]).p > 0.6);
});

test("market conditions are recognised", () => {
  const line = (f) => Array.from({ length: 60 }, (_, i) => f(i));
  assert.equal(regime(line((i) => 50_000 + i * 10)), "TRENDING");
  assert.equal(regime(line((i) => 50_000 + (i % 2) * 20)), "RANGING");
  assert.equal(regime(line(() => 50_000)), "RANGING");
  assert.equal(regime(line((i) => 50_000 + i * 0.1)), "TRANSITIONAL", "a steady but tiny move is not a trend");
});

test("fees, score limits and bet size", () => {
  assert.equal(fee(0.5), 0.02);
  assert.equal(fee(0.9), 0.01);
  assert.ok(scoreNeeded(MARKETS["15m"], 14) > scoreNeeded(MARKETS["15m"], 8));
  const bet = { p: 0.8, price: 0.7, drawdown: 0, vol: 50 };
  assert.ok(betShare(bet) > betShare({ ...bet, drawdown: 0.16 }));
  assert.equal(betShare({ ...bet, drawdown: 0.35 }), 0);
  assert.equal(betShare({ ...bet, drawdown: NaN }), 0);
  assert.equal(betShare({ ...bet, p: 0.7 }), 0);
  assert.equal(betShare({ ...bet, p: 0.99 }), 0.05);
});

test("a NO bet uses the NO price and the NO side of the book", () => {
  const g = good();
  const d = decide({ ...g, forecast: { ...g.forecast, p: 0.18, spot: 49_938 }, market: { ...g.market, yesAsk: 0.31, noAsk: 0.7 } });
  assert.equal(d.side, "NO");
  assert.equal(d.price, 0.7);
  assert.equal(d.context.depth, 350);
  assert.equal(d.allowed, true);
});

test("the page escapes text from outside", () => {
  const g = good();
  g.market.ticker = "<script>x</script>";
  const html = page({ ...g, feeds: sample().feeds, outlook: g.forecast, useSample: true, decision: decide(g) });
  assert.ok(!html.includes("<script>"));
});

test("docs/gates.md lists exactly the gates in the code", () => {
  const doc = readFileSync(new URL("../docs/gates.md", import.meta.url), "utf8");
  assert.deepEqual([...doc.matchAll(/^\| `([A-Z_]+)`/gm)].map((m) => m[1]), GATES.map((g) => g.name));
});
