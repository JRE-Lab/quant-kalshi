# How the original system worked

This page describes the full private system that this repository was cut down from: about 47,000 lines of Node.js, plus a small Python helper for futures data. It is based on my March 2026 whitepaper (v9.3.2), checked against the last version of the code. The system is switched off.

**Most of what is described here is not in this repository.** [The last section](#what-is-in-this-repository) shows which parts are.

## The whole pipeline

```mermaid
flowchart TD
  A[Live feeds] --> B[Price, volatility and market state]
  B --> C[Signals, one probability each]
  C --> D[Weighted forecast]
  D --> E[Bayesian smoothing]
  E --> F{Gates and decision score}
  F -->|blocked| G[Record why]
  F -->|allowed| H[Bet size]
  H --> I[Order program]
  G --> J[Settled results]
  I --> J
  J -->|update weights| D
```

One main Node.js process did nearly all the work. It re-evaluated each open market about every 2 seconds, for Bitcoin markets that close every 15 minutes or every hour. Ethereum data was collected too, as a step toward a second asset.

## Feeds with different speeds

| Speed | Examples |
|---|---|
| Streaming | Coinbase and Binance trades and order books, CME futures from Databento, Deribit volatility |
| About every minute | SynthData forecasts |
| 15 minutes to an hour | Nansen wallet flows, Alpha Vantage news, iVolatility |

Feeds fail in different ways, so old data was a constant problem. A frozen futures feed once looked like real agreement between two exchanges, and the fix was to check the age of the data before using it.

## Combining the signals

Each signal returns a probability and a confidence. The code knew more than 160 signal names by the end, but only a few had real influence at any time. The rest ran with almost no weight, so they could be measured before they were trusted.

A signal's weight is several numbers multiplied together:

```
weight = base weight
       x confidence
       x track record          (from the meta-learner)
       x overconfidence penalty
       x market state bonus
       x volatility scale
       x time of day
```

Signals whose final weight is under 0.01 are left out of the forecast but still recorded.

### Signals had to earn their weight

Each signal was scored with its Brier score, the average squared error of its probabilities. Lower is better, and always guessing 50% scores 0.25.

| Brier score | What happened |
|---|---|
| Above 0.27 | Weight cut to almost nothing |
| Above 0.25 | Weight capped low |
| Below 0.22 | Weight raised |
| Below 0.20 | Weight raised further |

A short list of signals could be exempted from this by hand. A later version also reduced signals that only repeated the market price, since those add nothing to a bet against it.

## Bayesian smoothing

The forecast changes every few seconds, and some of that is noise. The system kept a running belief for each market as a Beta distribution, starting with no opinion:

1. Fade the old evidence slightly: multiply it by 0.995.
2. Add new evidence. A stronger forecast, or more active signals, counts for more.
3. Blend: up to 40% running belief and 60% new forecast, building up over the first 100 updates.

The fading matters. Without it, the belief locks in early and stops reacting to new prices.

## Checking one venue against another

- **Agreement.** When order books on Coinbase and CME leaned the same way, confidence rose by 10%. When they disagreed, it fell by 15%.
- **Informed trading.** When trading was very one-sided on both venues at once, the bet was blocked. The code calls this VPIN, but it is a simpler version: the gap between buying and selling volume over 5 minutes.
- **Futures gap.** When futures and spot prices moved apart, the bet needed a bigger edge.

## A minimum edge that moves

The edge is the forecast minus the price actually paid, not the midpoint. The minimum started near 4% and rose when conditions were worse:

| Raised by | When |
|---|---|
| Disagreement | Signals pointed different ways |
| Time | Little time was left |
| Market state | Prices were moving sideways or changing direction |
| Volatility | The VIX or Bitcoin volatility was high |
| Futures gap | Futures and spot prices were far apart |
| Hour | The hour had been unreliable before |

The total was capped, so the rules could not add up to a system that never acts.

## Learning and testing

- **Walk-forward testing.** Train on 7 days, test on the next day, then move forward. Each test day is data the model has not seen. The tester included slippage and a delay.
- **Snapshots.** Every decision was saved with its inputs, including bets that were blocked, so a rule could be judged on what it stopped.
- **Loss patterns.** Each settled bet was tagged on eight measures, such as market state, volatility and time left, to find conditions that kept failing.
- **Drift detector.** Compared recent accuracy with the longer record.

## What went wrong, and what I took from it

| Problem | Lesson |
|---|---|
| A missing value could pass silently through the maths | Every gate treats a missing or broken number as a block |
| The drift detector blocked all bets, then waited for new bets before it would switch off | A safety stop needs a way out that does not depend on what it stops |
| A pause saved to disk stayed on after its limits were changed | Saved state needs checking against current settings |
| Settings lived in several places and could overwrite each other | All limits are in one file, `src/settings.js` |
| Two code paths used different settings for the same thing | There is one decision path, `src/decide.js` |
| Some rules worked against each other or were turned off and on | Each gate is one small rule, listed in [gates.md](gates.md) |

## What is in this repository

| Part | Here? |
|---|---|
| Live feeds | The free ones: Kalshi, Coinbase, Deribit, OKX and alternative.me |
| Signals | 7 |
| Weighted forecast | Yes, with fixed weights |
| Gates | 30, listed in [gates.md](gates.md) |
| Kelly bet size | Yes |
| Order program | Yes, separate and paper only |
| Learned weights and Brier scoring | No |
| Bayesian smoothing | No |
| Cross-venue checks | Only the `TOXIC_FLOW` gate, skipped without a CME feed |
| Walk-forward tester, snapshots, loss patterns | No |
| Ethereum | No |
