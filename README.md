# Quant-Kalshi

Quant-Kalshi tests whether a probability model is good enough to bet with on a yes/no prediction market, and refuses to bet when it is not.

![Report comparing runs with and without the skill gate, a calibration chart, and the reasons bets were refused](docs/images/report.png)

*Real output from `npm run demo`. The markets are simulated, so the dollar figures are not trading results.*

## Why it matters

A model can look smart and still lose money, because the market price is often the better forecast. This project asks the question that matters first: does the model beat the price? If it doesn't, it places no bets.

## What the demo shows

Each row is 100 runs of 3,000 simulated markets, starting with $1,000. The "skill gate" blocks betting unless the model has recently beaten the market price.

| Market | Skill gate | Typical bets | Typical end | Runs that lost money |
|---|---|---|---|---|
| Prices are sloppy, so the model has an edge | on | 119 | $1,493 | 23 of 100 |
| Prices are sloppy, so the model has an edge | off | 125 | $1,585 | 23 of 100 |
| Prices are sharp, so the model has no edge | on | 0 | $1,000 | 20 of 100 |
| Prices are sharp, so the model has no edge | off | 50 | $933 | 69 of 100 |

The gate costs a little when the model is good and helps a lot when it is not. It is not perfect: some runs still lose money. The simulated edge is also far larger than anything to expect from a real market.

## How it works

1. **Combine.** Three models each give a probability. Those with better recent scores get more weight.
2. **Correct.** If the model says 80% but is right 70% of the time, its numbers are adjusted. Only past results are used.
3. **Check.** Ten safety gates must all say yes. Missing or broken data counts as no.
4. **Size.** The bet is a quarter of the Kelly amount, after fees, and never more than 2% of the bankroll.
5. **Stop.** Betting halts for the day after a 5% loss, and halts completely after a 15% drop from the peak.

| File | What is in it |
|---|---|
| `src/model.js` | Combining and correcting probabilities |
| `src/gates.js` | The ten safety gates |
| `src/sizing.js` | Fees, edge and bet size |
| `src/scoring.js` | Brier score and calibration |
| `src/backtest.js` | Walks forward through the markets in order |
| `src/simulate.js` | Creates the simulated markets |

## Setup

You need Node.js 20 or newer. There is nothing else to install.

```bash
git clone https://github.com/JRE-Lab/quant-kalshi.git
cd quant-kalshi
npm run demo
```

Then open `report/index.html`.

## Status

- Working: everything described above, on simulated data.
- Not included: real market data, a Kalshi connection and order placing. This code cannot trade.
- I keep my Bitcoin research system private. This is a separate, smaller project that shows the evaluation and safety ideas, not that system's strategy.

## Tests

```bash
npm test
```

The 12 tests include a check that every gate refuses missing or broken data, and a check that later results cannot affect earlier decisions.

## How it was built

I designed, directed and tested this project, and built it with AI coding tools.

This is a research project, not financial advice.

## License

[MIT](LICENSE)
