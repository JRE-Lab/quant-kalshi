# Quant-Kalshi

**An automated quantitative trading and risk-management system for Kalshi Bitcoin prediction markets, built safety-first.**

> **Status:** This is a public, sanitized architecture and documentation view of a private production system. Credentials and strategy internals are intentionally omitted, and the modules here are representative stubs. The live system runs in paper / shadow mode, with real-money execution gated behind multiple fail-closed safety flags.

---

## Overview

Quant-Kalshi prices short-horizon Bitcoin outcomes on Kalshi's 15-minute and hourly markets. It fuses many probabilistic submodels into a single calibrated probability, then puts every candidate decision through a deep, fail-closed risk layer before sizing and (optionally) executing. The design priority is not raw signal but **survivability**: most of the system is the safety and evaluation machinery around the forecast, not the forecast itself.

## Pipeline

```
feeds  ->  submodels  ->  Brier auto-weighting  ->  raw pModel  ->  ~20 safety gates  ->  Kelly sizing  ->  BET / NOBET
```

1. **Feeds.** Real-time data from Coinbase (spot), Kalshi (markets), Databento (CME order book), and SynthData (volatility and distribution forecasts).
2. **Ensemble.** 15+ probabilistic submodels are combined in logit space, weighted by their **rolling Brier score**, so models that have been well-calibrated recently carry more weight.
3. **Forecast.** The weighted ensemble produces a raw model probability (`pModel`).
4. **Gates.** Every decision passes through roughly 20 independent safety gates (edge, spread, liquidity, feed-staleness, exposure, loss guard, and more). Any gate can veto, and gates fail closed.
5. **Sizing.** Surviving bets are sized by a fractional-Kelly rule under hard caps.
6. **Execution.** Order placement is gated behind dry-run flags; in paper mode no real orders are sent.

## Safety and risk architecture

This is the heart of the system, and the "risk management" in its name.

- **~20 fail-closed gates.** No single gate failure can let a bad bet through; gates default to NOBET on any uncertainty.
- **Stream gate.** If any feed goes stale, the system stops betting rather than trading on old data.
- **Live loss guard.** An independent kill switch halts trading on drawdown, separate from the gates.
- **Hard caps.** Per-position and daily-risk caps enforced at the execution chokepoint.
- **Dry-run by default.** Live execution requires explicitly enabling multiple flags; the safe default is paper mode.

## Evaluation

- **Walk-forward backtesting** rather than in-sample fitting.
- **Calibration and Brier scoring** as the primary quality metrics: being right *and* well-calibrated.
- **Replay drift tripwire.** Stored decision snapshots are re-run against the current logic to catch silent behavior drift.

## Autonomous monitoring

A set of autonomous Claude-powered agents continuously watch the live system: calibration drift, gate firing rates, decision-versus-replay divergence, and feed health. They observe and alert only; they never place or size trades. See [`agents/README.md`](agents/README.md).

## Tech stack

- **Core engine:** Node.js (real-time loop, feeds, decision pipeline)
- **Process management:** pm2 on a cloud VPS, running 24/7
- **Offline evaluation:** Python (calibration, Brier, AUC reporting)
- **Persistence:** append-only JSON snapshots of every decision for audit and replay

## Repository layout

```
quant-kalshi/
├── src/
│   ├── server/        Express dashboard API (status, decisions) + real-time loop
│   ├── feeds/         Coinbase, Kalshi, Databento, SynthData
│   ├── ensemble/      submodels + Brier auto-weighting + logit ensemble
│   ├── forecast/      builds the raw model probability (pModel)
│   ├── decision/      makeBetDecision, the ~20 safety gates, Kelly sizing
│   ├── execution/     order placement (dry-run gated) + settlement
│   ├── risk/          live loss guard + hard caps
│   └── util/          logging + config
├── backtest/          walk-forward harness, replay tripwire, metrics
├── agents/            autonomous monitoring agents (calibration, drift, gates)
├── analysis/          Python offline evaluation (calibration, Brier, AUC)
├── data/              decision snapshots (gitignored)
├── scripts/           health checks
└── docs/              architecture, gates, ensemble notes
```

## Disclaimer

This is a personal research and engineering project. It is not financial advice and not an invitation to trade. It is designed to run in paper / shadow mode, and nothing in this repository exposes live credentials or the production strategy.

## License

[MIT](LICENSE)
