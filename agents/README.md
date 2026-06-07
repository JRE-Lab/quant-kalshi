# Autonomous monitoring agents

A set of Claude-powered agents continuously watch the live system and surface problems a static dashboard would miss. Each agent owns one question and runs on its own cadence.

- **Calibration monitor:** is the model still well-calibrated, or is it drifting.
- **Drift tripwire:** do live decisions still match a replay of the same inputs through current logic.
- **Gate monitor:** are any safety gates firing far more or far less than usual.
- **Feed-health monitor:** are all data feeds fresh and consistent.

Agents only observe and alert. They never place or size trades.
