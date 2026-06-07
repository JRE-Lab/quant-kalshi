# Safety gates

The risk layer is the point of the system. A forecast only becomes a bet if it survives every gate, and gates fail closed: any uncertainty resolves to NOBET.

Representative gates:

- **Edge gate:** require a minimum |p - 0.5| before risking anything.
- **Spread gate:** skip markets whose bid/ask spread is too wide to trade profitably.
- **Liquidity gate:** require enough depth to enter and exit.
- **Stream gate:** if any feed is stale, stop betting rather than trade on old data.
- **Exposure gate:** cap concurrent and total exposure.
- **Loss guard:** halt betting after a drawdown threshold.

The live loss guard runs independently of the gates as a last-line kill switch.
