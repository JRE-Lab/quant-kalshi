# The gates

Every gate must pass before a bet is allowed. If a value is missing or is not a number, the gate blocks.

| Gate | 15-minute market | Hourly market |
|---|---|---|
| **Market** | | |
| `NO_QUOTE` | Real prices on both sides | same |
| `STALE_QUOTE` | Price is under 2 seconds old | same |
| `SPREAD` | 5c or less, unless the edge is 7% or more | 10c or less, same exception |
| `DEPTH` | At least 20 contracts on offer | same |
| `STRIKE_DISTANCE` | At least half a normal move away from the strike | same |
| **Price** | | |
| `PRICE_FLOOR` | 65c or more | 30c or more |
| `PRICE_CEILING` | 90c or less | 65c or less |
| `CONTRARIAN_YES` | No YES under 50c with an edge of 10% or more | not used |
| **Forecast** | | |
| `ENSEMBLE_SIZE` | At least 3 signals | same |
| `DISAGREEMENT` | 0.15, or up to 0.22 when there are few signals | 0.20, or up to 0.22 |
| `CONVICTION` | At least 20 points away from 50% | same |
| `SCORE` | 0.70, higher in the first 4 minutes | 0.65, higher early on |
| **Edge** | | |
| `MISPRICING` | Forecast is at least 10 points above the price | same |
| `EDGE_MIN` | 4% to 6% after slippage, depending on conditions | same |
| `EDGE_CAP` | Under 13.5% for YES, 15% for NO | same |
| `EDGE_DEAD_ZONE` | Not between 10% and 25% | same |
| `EV_AFTER_FEES` | Above zero after Kalshi's fee | same |
| `WORST_CASE` | Not below zero after also paying the spread | same |
| **Conditions** | | |
| `TRENDING` | No bets in a strong trend | same |
| `TRANSITIONAL` | No bets when the market is between states | same |
| `EXTREME_VOLATILITY` | Under 80% a year | same |
| `TOXIC_FLOW` | Not when informed trading is high on Coinbase and CME together. Needs a paid feed, skipped without it | same |
| `NEWS_BLACKOUT` | Not during the windows in `blackouts.json` | same |
| **Timing** | | |
| `TIME_LEFT` | At least 30 seconds | At least 5 minutes |
| `LATE_ENTRY` | Last 2 minutes need a bigger edge and a tight spread | same |
| **Account** | | |
| `DAILY_BETS` | 20 a day | same |
| `DAILY_LOSS` | Stop at $60 | Stop at $80 |
| `DRAWDOWN_HALT` | Stop at 35% below the peak | same |
| `REPEAT_BET` | 3 minutes between identical bets | same |
| `ONE_PER_MARKET` | One bet | not used |

`EDGE_CAP` and `EDGE_DEAD_ZONE` overlap. Both were in the original, so both are here.

## What differs from the original

- **No overrides.** In the original, a high score could override some gates. Here nothing can.
- **Limits that are always on.** The original's last paper settings turned the daily loss limit off in practice and allowed transitional markets. Here both gates are on, using the limits from its settings table.
- **One check, one place.** The original tested some rules twice, before and after scoring.
- **Stale prices.** `STALE_QUOTE` comes from the order program, which uses the same 2 seconds.
- **Volatility.** `EXTREME_VOLATILITY` uses Deribit's DVOL in place of the paid SynthData forecast.
- **Score.** One small part of the original score, a preference between YES and NO, is left out, along with adjustments that needed paid feeds and the calibration history.

## Filters left out

These were in the original but are not here, because they need stored history or a paid feed, or were switched off in its last settings.

| Filter | What it did |
|---|---|
| Calibration uncertainty | Raised the minimum edge when past forecasts were unreliable |
| Loss pattern | Blocked bets that looked like past losing ones |
| Drift detector | Raised the minimum edge when a model's accuracy changed |
| VIX pause | Paused during stock market stress |
| Blocked hours | Skipped chosen hours of the day |
| Price dead zone | Avoided contracts priced near even |
| SynthData confidence | Blocked when the outside forecast was close to 50% |
| Futures basis | Raised the minimum edge when futures and spot prices moved apart |
