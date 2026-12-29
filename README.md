# Quantitative Finance

The decision layer of my Bitcoin prediction market system: it reads live market data, makes a forecast, and allows a bet only if 30 gates agree.

![Live check of one market, showing the data sources, the signals and which of the 30 gates passed or blocked](docs/images/gate-check.png)

*Real output from `npm run check` on live public data.*

## Why it matters

A trading system needs a good reason to act and many reasons not to. Most of the work in this one went into the second part: refusing stale prices, thin markets, disagreeing signals, and edges that look too good to be true.

## How it works

```mermaid
flowchart LR
  A[Data sources] --> B[Signals]
  B --> C[One forecast]
  C --> D{30 gates}
  D -->|any block| E[No bet]
  D -->|all pass| F[Bet size]
  F -.->|not connected here| G[Order program]
```

1. **Read.** Six public feeds plus the Kalshi market. A feed that fails is left out, never guessed.
2. **Forecast.** Each signal gives a chance that Bitcoin finishes above the strike. They are combined by weight and confidence.
3. **Check.** Every gate runs, so you see all the reasons and not just the first. Missing data counts as a block.
4. **Size.** A reduced Kelly fraction, never above 5%, and cut further in a drawdown.

### The gates

| Group | Gates | What they stop |
|---|---|---|
| Market | 5 | Missing or old prices, wide spreads, thin books, coin flips |
| Price | 3 | Long shots and near-certain contracts |
| Forecast | 4 | Too few signals, signals that disagree, weak forecasts |
| Edge | 6 | Edges too small to pay the costs, or too large to believe |
| Conditions | 5 | Trends, extreme volatility, informed trading, news releases |
| Timing | 2 | Bets in the final moments |
| Account | 5 | Too many bets, daily loss, drawdown, repeats |

Every rule and its limits are in [docs/gates.md](docs/gates.md).

### The full system

The original also learned how much to trust each signal, smoothed its forecasts, compared exchanges and tested itself on unseen days. [docs/architecture.md](docs/architecture.md) explains how, what went wrong, and which parts are here.

### Data sources

Included here. These are free, and none needs a key.

| Source | What it gives |
|---|---|
| Kalshi | The market: strike, prices, depth and closing time |
| Coinbase | One-minute prices, recent trades and the order book |
| Deribit | DVOL, the volatility options traders expect |
| OKX | Perpetual futures funding rate |
| alternative.me | Fear and Greed index |

Also connected to the original system at some point, but not included here. Most need a key or a paid plan.

| Source | What it gave |
|---|---|
| SynthData | Outside price forecasts, volatility and liquidation estimates |
| Databento | CME Bitcoin futures order book and trades |
| CoinGlass | Open interest, liquidations and long/short ratios |
| Nansen | Large wallet flows |
| iVolatility | Implied volatility for Bitcoin futures and ETFs |
| Binance | Futures trades, order book and liquidations |
| Bybit | Futures positioning |
| Kraken | A second Bitcoin price |
| Coinbase Advanced | Live order book stream and futures data |
| Polymarket | Prices on similar markets and large trader activity |
| Limitless | Prices on similar markets |
| CCXT | Funding, open interest and order books across several exchanges |
| FRED | Dollar index, VIX and S&P 500 |
| Farside | Daily Bitcoin ETF flows |
| CryptoPanic | Breaking news |
| Alpha Vantage | News sentiment |

## Setup

You need Node.js 20 or newer. There is nothing else to install.

```bash
git clone https://github.com/JRE-Lab/quantitative-finance.git
cd quantitative-finance
npm run check
```

Then open `report/index.html`. For the hourly market, use `npm run check -- --market 1h`. To try it without internet, use `npm run sample`.

| Path | What is in it |
|---|---|
| `src/feeds.js` | Data sources |
| `src/signals.js` | Signals and how they are combined |
| `src/gates.js` | The gates |
| `src/settings.js` | The limits |
| `src/decide.js` | Edge, score and bet size |
| `executor/` | A separate order program that stops when unsure. [How it works](executor/README.md) |

## Status

- Working: live checks on 15-minute and hourly markets, all 30 gates, and the order program on paper.
- `TOXIC_FLOW` needs a paid feed, so it is skipped and marked as skipped.
- `blackouts.json` ships empty. Add news windows as `{"from": "...", "to": "..."}`.
- The check has no account access and cannot place a bet. It is not connected to the order program.
- This is a cleaned-up version, not the full system. The original has about 47,000 lines and many more signals. It is private and currently switched off.
- Passing the gates does not mean a bet will win. This repository makes no claim about returns.

## Tests

```bash
npm test
```

The 14 tests include one that makes every gate block, and one that feeds each gate missing and broken values. The order program has 30 tests of its own.

## How it was built

I designed, directed and tested this project, and built it with AI coding tools.

This is a research project, not financial advice.

## License

[MIT](LICENSE)
