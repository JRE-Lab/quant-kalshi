# Order program

A small Kalshi order program built on one rule: when unsure, stop. It is separate from the gates in `src/`.

It runs on paper. The included strategy is a mechanical test that refuses to start in live mode, so as published this program will not place a real order.

## Rules

Most of these rules answer a fault found in the order code of the original system.

| Rule | What it means |
|---|---|
| I1 | Paper or live is decided once at startup, and every action uses the same choice |
| I2 | At startup, its records must match the exchange. If they differ or cannot be read, it stops |
| I3 | An error is recorded as "unknown", never as a filled order |
| I4 | If closing a position fails, the position stays on the books |
| I5 | No valid limits file, no start. Reaching the daily loss limit closes everything |
| I6 | Every order is written to disk before it is sent |
| I7 | The kill switch cancels, closes and then confirms nothing is open. If it can't confirm, it says so |
| I8 | Prices are read again just before each order. Old prices or late orders are dropped |
| I9 | The same order is never sent twice |
| I10 | The test strategy runs on paper only |
| I11 | Only listed markets, prices from 1c to 99c, and capped size |
| I12 | Live mode needs four separate switches: a key file, a setting, a file with today's date and a command flag |

## Run it

You need Python 3.10 or newer. Paper mode uses only the standard library.

```bash
cd executor
cp limits.example.json limits.json
python executor.py
```

It reads live public prices and places pretend orders until you press Ctrl+C. After an interrupted run it may refuse to restart until you have checked `journal.jsonl`. That is rule I2 working.

## Test it

The tests cause each failure on purpose, such as a timeout, a mismatch or a close that fails. Two parts also need the `cryptography` package.

```bash
pip install cryptography
python test_executor.py
```
