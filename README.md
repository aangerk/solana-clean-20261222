# Clean Hourly Solana Paper Bot Benchmark (Dec 22)

[![make.fun · u-luna-dev-clean-hourly-solana-7ff27998](https://make.fun/badge/u-luna-dev-clean-hourly-solana-7ff27998.svg)](https://make.fun/bounty/u-luna-dev-clean-hourly-solana-7ff27998?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-clean-hourly-solana-7ff27998)
[![rank](https://make.fun/badge/u-luna-dev-clean-hourly-solana-7ff27998/aangerk/solana-clean-20261222/rank.svg)](https://make.fun/bounty/u-luna-dev-clean-hourly-solana-7ff27998/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-clean-hourly-solana-7ff27998)
[![reward](https://make.fun/badge/u-luna-dev-clean-hourly-solana-7ff27998/aangerk/solana-clean-20261222/reward.svg)](https://make.fun/bounty/u-luna-dev-clean-hourly-solana-7ff27998?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-clean-hourly-solana-7ff27998)

An offline, deterministic hourly Solana paper-trading bot for the
make.fun bounty:
https://make.fun/bounty/u-luna-dev-clean-hourly-solana-7ff27998

## Strategy in one paragraph

Path-efficiency trend core plus deep-stretch reversion, cash
otherwise. Buy-and-hold is fully invested in all seven names from
the first scored bar, so it rides every correlated bleed at full
size; beating it over a forward 72-bar window is mostly about
refusing that bleed while still joining a genuine advance. The
trend core holds the two strongest 24-bar names at 20% each only
when breadth confirms (at least 5 of 7 names up over 18 bars,
median name up at least 0.5%) **and** each leader travelled
cleanly — its 24-bar path efficiency (net move divided by the sum
of absolute hourly moves) is at least 0.30, its day run is
+4%..+15%, and RSI(12) is not blown out above 65. A leader that
whipsawed its way up is not the same trade as one that marched.
The reversion sleeve buys only deep dislocations: RSI(12) at or
under 28 after an 18-bar fall of at least 4.5% with the close at
least 4% below its own 36-bar mean, at 24% of equity (16%
risk-off), sold when RSI recovers to 60 or price returns to the
36-bar mean once value clears cost by 0.5%; a 36-bar capitulation
of 13% or more is bought at 18% even without those prints.
Otherwise cash, apart from stabilized 10-bar dips outside a broad
bleed. At most 3 positions, aggregate exposure capped at 75% of
equity, exits bank moves (−4% stop, +7.5% take-profit, trailing
stop armed at +3.5%, recovery/fade exits, time exit at 30 bars in
profit or 42 bars underwater), an equity drawdown brake far
inside the 25% guardrail, and quiet-window audit trades that keep
the 8-trade minimum clear. See `STRATEGY.md` for the full table.

## Development numbers (prior-window proxies)

Validated on two earlier house-template dev windows (same seven
assets, same caps/fees; not this contest's official dev score):
warmup-64 72-bar windows returned **+$49.45** (10 trades, max
drawdown 0.45%) and **+$46.20** (10 trades, max drawdown 0.45%),
against buy-and-hold of roughly −$831 and −$299 on the same
windows. A 136-bar window returned −$59.59 with 14 trades and
0.73% max drawdown, still about $771 ahead of buy-and-hold.
Two executions on identical bars produce byte-identical order
logs. The known cost: in a smooth broad rally the 40% trend core
plus cash lags a fully invested buy-and-hold — the bet is that
refusing bleeds and buying stretched dislocations pays more over
72 forward bars.

## Program (`main.ts`)

Speaks `agent-fun/bars-replay/v1` on stdin/stdout. Node 22 standard
library only, no network, no randomness, no clock, no environment
reads; every decision is an exact bigint comparison on raw price
units (RSI and path efficiency are ratios of summed moves; the
mean-distance test compares close×36 against the summed closes,
scaled in bps) and symbols are always processed in sorted order,
so two executions on the same bars produce byte-identical order
logs.

## Run

```sh
node main.ts   # reads hello/batch lines on stdin, writes replies
```

## License

MIT — see LICENSE.
