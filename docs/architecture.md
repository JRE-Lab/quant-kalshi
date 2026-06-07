# Architecture

Quant-Kalshi is a Node.js real-time system with a Python offline-evaluation layer. The core loop polls market and price feeds, runs an ensemble forecast, and routes the result through a deep safety layer before sizing and (optionally) executing on Kalshi.

## Flow

1. Feeds: Coinbase (spot), Kalshi (markets), Databento (CME order book), SynthData (vol/distribution).
2. Ensemble: 15+ submodels combined in logit space, weighted by rolling Brier score.
3. Forecast: produce the raw model probability (pModel).
4. Gates: roughly 20 independent, fail-closed safety gates; any gate can veto.
5. Sizing: fractional-Kelly under hard caps.
6. Execution: dry-run gated; paper mode sends no real orders.
7. Persistence: every decision is written to an append-only snapshot for audit and replay.
