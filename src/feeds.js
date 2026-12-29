// The free, public data sources. Each one loads on its own, so one failing feed cannot stop the rest.
// A failed feed is reported as failed. It is never replaced with a guess.
const KALSHI = "https://api.elections.kalshi.com/trade-api/v2/markets";
const num = (x) => {
  const n = x === null || x === "" ? NaN : Number(x);
  if (!Number.isFinite(n)) throw new Error("not a number");
  return n;
};

async function getJson(url, get) {
  const res = await get(url, { signal: AbortSignal.timeout(8_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** One Kalshi market. An empty side of the book has an ask of 0 or 1, which the gates refuse. */
export function readMarket(m, now = Date.now()) {
  return {
    ticker: m.ticker, strike: num(m.floor_strike), closesAt: Date.parse(m.close_time),
    yesAsk: num(m.yes_ask_dollars), noAsk: num(m.no_ask_dollars),
    spread: num(m.yes_ask_dollars) - num(m.yes_bid_dollars),
    depth: { YES: num(m.yes_ask_size_fp), NO: num(m.yes_bid_size_fp) }, // buying NO fills against YES bids
    quotedAt: now,
  };
}

/** The next market to close. When several share a closing time, the one priced closest to even. */
export async function findMarket(series, get = fetch) {
  const { markets } = await getJson(`${KALSHI}?series_ticker=${series}&status=open&limit=1000`, get);
  const open = markets.filter((m) => Date.parse(m.close_time) > Date.now() && m.floor_strike != null);
  if (!open.length) throw new Error(`no open ${series} market`);
  const next = Math.min(...open.map((m) => Date.parse(m.close_time)));
  const gap = (m) => Math.abs(m.yes_ask_dollars - 0.5);
  return readMarket(open.filter((m) => Date.parse(m.close_time) === next).sort((a, b) => gap(a) - gap(b))[0]);
}

export const refreshMarket = async (ticker, get = fetch) => readMarket((await getJson(`${KALSHI}/${ticker}`, get)).market);

export const FEEDS = {
  candles: {
    source: "Coinbase", gives: "one-minute prices",
    url: () => "https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60",
    read: (d) => d.slice(0, 60).reverse().map((c) => num(c[4])),
  },
  trades: {
    source: "Coinbase", gives: "average trade price over the last 60 seconds",
    url: () => "https://api.exchange.coinbase.com/products/BTC-USD/trades?limit=1000",
    read: (d) => {
      const newest = Date.parse(d[0].time);
      const recent = d.filter((t) => newest - Date.parse(t.time) <= 60_000).map((t) => num(t.price));
      return { last: num(d[0].price), average60: recent.reduce((a, b) => a + b, 0) / recent.length };
    },
  },
  book: {
    source: "Coinbase", gives: "buy and sell orders near the price",
    url: () => "https://api.exchange.coinbase.com/products/BTC-USD/book?level=2",
    read: (d) => {
      const total = (side) => side.slice(0, 50).reduce((sum, [, size]) => sum + num(size), 0);
      const bids = total(d.bids), asks = total(d.asks);
      return { imbalance: num((bids - asks) / (bids + asks)) };
    },
  },
  dvol: {
    source: "Deribit", gives: "DVOL, the volatility options traders expect",
    url: (now) => `https://www.deribit.com/api/v2/public/get_volatility_index_data?currency=BTC&resolution=60&start_timestamp=${now - 3_900_000}&end_timestamp=${now}`,
    read: (d) => ({ now: num(d.result.data.at(-1)[4]), change1h: num(d.result.data.at(-1)[4] - d.result.data[0][4]) }),
  },
  funding: {
    source: "OKX", gives: "perpetual futures funding rate",
    url: () => "https://www.okx.com/api/v5/public/funding-rate?instId=BTC-USDT-SWAP",
    read: (d) => ({ rate: num(d.data[0].fundingRate) }),
  },
  fearGreed: {
    source: "alternative.me", gives: "Fear and Greed index",
    url: () => "https://api.alternative.me/fng/?limit=1",
    read: (d) => ({ value: num(d.data[0].value) }),
  },
};

/** Returns { name: { ok, data } } or { name: { ok: false, error } } for every feed. */
export async function loadFeeds(get = fetch, feeds = FEEDS) {
  return Object.fromEntries(await Promise.all(Object.entries(feeds).map(async ([name, feed]) => {
    try {
      return [name, { ok: true, data: feed.read(await getJson(feed.url(Date.now()), get)) }];
    } catch (e) {
      return [name, { ok: false, error: e.message }];
    }
  })));
}
