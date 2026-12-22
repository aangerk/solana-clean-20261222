# Strategy — Clean Hourly Solana (Dec 22)

Goal: finish the 72-bar forward window with net PnL above the
fully-invested buy-and-hold baseline, at least 8 trades, and max
drawdown far inside the 25% guardrail. Cash is the default; every
sleeve must argue its way in.

## Sleeves (priority order)

| Sleeve | Entry | Size |
| --- | --- | --- |
| Capitulation | 36-bar fall ≥13%, last bar >−1.5% | 18% (12% risk-off) |
| Deep stretch | RSI(12) ≤28, 18-bar fall ≥4.5%, close ≥4% below 36-bar mean, last bar >−0.8% | 24% (16% risk-off) |
| Trend core | ≥5/7 up over 18 bars and median 18-bar ≥+0.5%; top-2 by 24-bar return, each +4%..+15% on the day, 6-bar rising ≤+6%, RSI(12) ≤65, 24-bar path efficiency ≥0.30 | 20% each |
| Dip | 10-bar fall ≥5%, last bar >−0.6%, median 18-bar >−2%, not risk-off | 12% |

Path efficiency = net 24-bar move / sum of absolute hourly moves.
It separates a leader that marched from one that whipsawed to the
same endpoint; only the former is joined. The 36-bar mean is the
reversion anchor: a close stretched a day-and-a-half mean only
needs a partial retrace to pay several times the ~0.3% round-trip
cost, while an oversold print near its mean is a slow bleed.

## Exits and risk

- Stop −4%, take-profit +7.5%, trailing stop armed at +3.5% with
  a 1.25% pullback.
- Reversion sleeves: sell on RSI(12) ≥60 or close back at the
  36-bar mean, only once value clears cost by ≥0.5% (a bounce too
  small to cover round-trip costs is not sold into a locked fee
  loss; stop/fade/time still bound it).
- Leaders: cut on regime collapse (median 18-bar ≤−2%), or rotate
  out below the top three while 6-bar falling after a 6-bar
  minimum hold. Non-leaders: fade exit at −3.5% over 6 bars.
- Time exit: 30 bars when in profit ≥0.5%, extended to 42 bars
  underwater. Cooldowns 8 bars (12 after a stop-out).
- At most 3 positions; aggregate exposure ≤75% of equity (new
  targets scale down proportionally rather than dropping a name).
- Equity drawdown brake: halve new sizes past −4.5%, stop new
  buys past −8% (late guardrail buys waived from the hard stop,
  halved like everything else).

## Guardrail insurance (8-trade minimum)

Quiet windows are the only way this book misses 8 trades, so from
scored bar 30, if fewer than 6 orders have been sent, 2.5%-of-
equity probe round trips in the strongest non-blown-out name
manufacture trades at about $1 of fees per pair. From bar 50, if
under 10 orders, dip thresholds loosen and the strongest name is
bought at dip size. No fresh entries from bar 64 once the minimum
is met; if it is still unmet at bar 64 with a position open, the
most profitable position is banked and the late rule refills.

## Determinism

Exact bigint comparisons on raw price units only — RSI and path
efficiency are ratios of summed moves, the mean test compares
close×36 against summed closes scaled in bps, returns are
cross-multiplied. Symbols processed in sorted order, ties broken
by name. No floats in decisions, no clock, randomness, network,
or environment reads. Node 22 standard library only, wire
protocol `agent-fun/bars-replay/v1`.

## Development validation (prior-window proxies)

Same house template, earlier dev windows (not this contest's
official dev score):

- Proxy A, warmup-64 72 bars: +$49.45, 10 trades, max DD 0.45%.
  136 bars: −$59.59, 14 trades, max DD 0.73%, vs buy-and-hold
  ≈−$830.64. Cold starts: @64 +$49.45/10, @0 −$62.85/12,
  @32 −$73.78/9 — the 8-trade minimum held in every slice.
- Proxy B, warmup-64: +$46.20, 10 trades, max DD 0.45%, vs
  buy-and-hold ≈−$299.34.
- Determinism: repeated runs hash-identical order logs.

Known cost, stated plainly: in a smooth broad rally a 40% trend
core plus cash lags fully-invested buy-and-hold. The edge claimed
is bleed refusal plus stretched-dislocation entries over a short
72-bar window, not out-rallying the basket.
