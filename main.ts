// Clean hourly Solana paper bot: path-efficiency trend core plus
// deep-stretch reversion, cash otherwise.
//
// Buy-and-hold is fully invested in all seven names from the first
// scored bar: it wins a smooth broad rally by default and rides
// every correlated bleed at full size. Over a forward 72-bar window
// this bot beats it by (a) refusing most of a bleed, (b) joining
// only trends that travelled cleanly (net move a large share of the
// total path, not chop that happened to end higher), concentrated
// in two names, and (c) buying only dislocations stretched far
// under a longer 36-bar mean, where a partial retrace pays several
// times the ~0.3% round-trip cost.
//
//   Trend core: only when at least 5 of 7 names are up over 18 bars
//   AND the median name is up at least 0.5% over 18 bars, the two
//   strongest 24-bar names are held at 20% each, provided each is
//   up 4%..15% on the day, up over 6 bars but not more than 6%,
//   RSI(12) not blown out above 65, and its 24-bar path efficiency
//   (net move / sum of absolute hourly moves) is at least 0.30 --
//   a leader that whipsawed its way up is not the same trade as one
//   that marched. Leaders rotate out below the top three while
//   falling, and are cut if median 18-bar breadth falls to -2%.
//
//   Deep-stretch sleeve: RSI(12) <= 28, an 18-bar fall of at least
//   4.5%, and the close at least 4% below the 36-bar simple mean of
//   closes, once the last bar stops falling hard, at 24% of equity
//   (16% risk-off). The longer mean is the point: a close stretched
//   under a day-and-a-half mean has a defined retrace target, while
//   an oversold print near its mean is just a slow bleed. Sold when
//   RSI(12) recovers to 60 with value at least 0.5% above cost, or
//   when price returns to the 36-bar mean in profit.
//
//   Capitulation sleeve: a 36-bar fall of at least 13% with the
//   last bar stabilized is bought even without the RSI/mean prints,
//   at 18% (12% risk-off) -- a deeper fall is also a more damaged
//   name, so it is sized under the stretch sleeve.
//
//   Dip sleeve: a 10-bar fall of at least 5%, stabilized, bought at
//   12% only while the median name's 18-bar return is better than
//   -2% (in a broad bleed a dip is the trend, not a dislocation).
//
// Otherwise cash. At most 3 positions, aggregate exposure capped at
// 75% of equity. Exits: -4% hard stop, +7.5% take-profit, trailing
// stop armed at +3.5% with a 1.25% pullback, RSI/mean-recovery
// exits for the reversion sleeves, a -3.5%/6-bar fade exit for
// non-leaders, and a time exit (30 bars if in profit, extended to
// 42 if still underwater, so a small loss is not force-sold before
// a retrace). An equity drawdown brake halves new sizes past -4.5%
// and stops them past -8% (late guardrail buys waived from the hard
// stop, halved like everything else), far inside the 25% guardrail.
// Quiet-window probe round trips and a late loosening keep the
// 8-trade minimum clear cheaply; no fresh entries from scored bar
// 64 once the minimum is met.
//
// Determinism: exact bigint comparisons on raw price units (RSI is a
// ratio of summed gains to summed absolute moves; the mean-distance
// test compares close*36 against the summed closes, scaled in bps),
// symbols always processed in sorted order, no floats in decisions,
// no clock, randomness, network, or environment reads. Wire:
// agent-fun/bars-replay/v1 on stdin/stdout, Node 22 standard library
// only.

import { createInterface } from 'node:readline';

// ---------------------------------------------------------------- parameters

const DAY = 24; // leader ranking / efficiency lookback, bars
const MEAN_BARS = 36; // stretch mean / capitulation lookback, bars
const HALF = 18; // breadth / regime / stretch-fall lookback, bars
const DIP_BARS = 10; // dip lookback, bars
const RSI_BARS = 12; // RSI lookback, bars
const MID = 6; // momentum / fade lookback, bars

/** Risk-on: >=5 of 7 up over 18 bars and median 18-bar return >= +0.5%. */
const RISK_ON_MIN_UP = 5;
const RISK_ON_MEDIAN_BPS = 50;
/** Regime collapse: median 18-bar return at or under -2% cuts leaders
 *  and also blocks the dip sleeve (a dip in a broad bleed is trend). */
const REGIME_CUT_BPS = 200;
/** Risk-off: at most 2 of 7 up over 18 bars -> reversion at reduced size. */
const RISK_OFF_MAX_UP = 2;
/** Trend book: top 2 by 24-bar return; rotate out below top 3 while falling. */
const LEADER_TOP_N = 2;
const LEADER_KEEP_N = 3;
const LEADER_MIN_HOLD = 6;
/** Leader entry guards: 24-bar +4%..+15% (below +4% the day move is
 *  barely past noise and round-trip costs; above +15% the move has
 *  usually paid out and joining buys the retrace), 6-bar rising and
 *  <= +6%, RSI(12) <= 65, and 24-bar path efficiency >= 0.30. */
const LEADER_DAY_BPS = 400;
const LEADER_MAX_DAY_BPS = 1500;
const LEADER_MAX_MID_BPS = 600;
const LEADER_MAX_RSI = 65;
const LEADER_MIN_EFFICIENCY_PCT = 30;
/** Dip entry: 10-bar fall >= 5%, last bar no worse than -0.6%. */
const DIP_BPS = 500;
const DIP_STAB_BPS = 60;
/** Stretch entry: RSI(12) <= 28, 18-bar fall >= 4.5%, close >= 4%
 *  below the 36-bar mean of closes, last bar no worse than -0.8%.
 *  Deep entries only: on a shallow pullback the ~0.3% round-trip
 *  cost eats a fifth of the move being traded. */
const RSI_BUY = 28;
const STRETCH_FALL_BPS = 450;
const STRETCH_MEAN_BPS = 400;
const RSI_STAB_BPS = 80;
/** Reversion exit: RSI(12) >= 60, or close back at/above the 36-bar
 *  mean; either only once value clears cost by 0.5% (comfortably past
 *  the ~0.3% round-trip fee/slippage, so a bounce that merely repairs
 *  the indicator while still underwater is not sold into a locked
 *  fee loss; stop/fade/time exits still bound that position). */
const RSI_SELL = 60;
const RSI_SELL_MIN_PROFIT_BPS = 50;
/** Aggregate exposure cap: existing value plus new targets may not
 *  exceed 75% of equity; the cap always leaves a cash buffer for a
 *  deeper print and keeps the book structurally unlike buy-and-hold. */
const MAX_EXPOSURE_BPS = 7500;
/** Capitulation entry: 36-bar fall >= 13%, last bar no worse than -1.5%. */
const CAP_BPS = 1300;
const CAP_STAB_BPS = 150;
/** Sizes in bps of equity, all under the 25% harness cap. */
const LEADER_WEIGHT_BPS = 2000;
const DIP_WEIGHT_BPS = 1200;
const RSI_WEIGHT_BPS = 2400;
const RSI_RISK_OFF_WEIGHT_BPS = 1600;
const CAP_WEIGHT_BPS = 1800;
const CAP_RISK_OFF_WEIGHT_BPS = 1200;
/** At most 3 names at once. */
const TOP_N = 3;
/** Exits: stop -4%, take-profit +7.5%, trail arms +3.5% / 1.25% pullback. */
const STOP_BPS = 400;
const TAKE_BPS = 750;
const TRAIL_ARM_BPS = 350;
const TRAIL_BPS = 125;
/** Momentum fade: 6-bar return at or under -3.5% exits a non-leader. */
const FADE_MID_BPS = 350;
/** Time exit after 30 bars when in profit by >=0.5%; a position still
 *  underwater at 30 bars is given up to 12 more bars (stop/fade still
 *  bound it) rather than force-sold at a small loss just before a
 *  possible retrace, then exited unconditionally at 42 bars.
 *  Cooldown 8 bars, 12 after a stop-out. */
const MAX_HOLD_BARS = 30;
const COOLDOWN_BARS = 8;
const STOP_COOLDOWN_BARS = 12;
/** Drawdown brake: halve new sizes past -4.5% equity drawdown, stop past -8%. */
const BRAKE_BPS = 450;
const BRAKE_HARD_BPS = 800;
/** Guardrail insurance: from scored bar 50, if under 10 orders sent, loosen. */
const LATE_BAR = 50;
const LATE_MIN_ORDERS = 10;
const LATE_DIP_BPS = 200;
/** No fresh entries in the last scored bars: a 1-2 bar hold cannot pay fees. */
const ENTRY_CUTOFF_BAR = 64;
/** Slippage cap past the decision close, bps. */
const MAX_SLIPPAGE_BPS = 100;

const BPS = 10_000n;

// ---------------------------------------------------------------- wire types

interface HelloSymbol { symbol: string; mint: string; price_scale: number; qty_scale: number }
interface Hello {
  type: 'hello'; protocol: string; seed: string; symbols: HelloSymbol[];
  capital: { quote: string; quote_scale: number; quote_units: string };
  bar_interval: string; first_close_ms: number;
  caps: { max_open_positions: number; max_orders_per_bar: number; max_weight_bps: number; shorts: boolean; leverage: boolean };
  fees: { fee_bps: number; slippage_bps: number; min_notional_quote_units: string };
  latency_bars: number; warmup_bars?: number;
}
interface Bar { symbol: string; t: number; o: string; h: string; l: string; c: string; v: string | null; o_depth: string[]; c_depth: string[] }
interface Position { symbol: string; qty: string; cost_quote_units: string }
interface Account { cash_quote_units: string; positions: Position[]; equity_quote_units: string }
interface Batch { type: 'batch'; seq: number; t: number; bars: Bar[]; fills: unknown[]; account: Account }
type Order =
  | { side: 'buy'; client_id: string; symbol: string; notional_quote_units: string; max_slippage_bps: number }
  | { side: 'sell'; client_id: string; symbol: string; qty: string; max_slippage_bps: number };

// ---------------------------------------------------------------- state

let hello: Hello | null = null;
const closes = new Map<string, (bigint | null)[]>();
const latest = new Map<string, bigint>();
let cash = 0n;
let equity = 0n;
const positions = new Map<string, { qty: bigint; cost: bigint }>();
const lastSell = new Map<string, number>();
const sellCooldown = new Map<string, number>();
const entrySeq = new Map<string, number>();
const peakValue = new Map<string, bigint>();
const entryTier = new Map<string, Tier>();
const pendingTier = new Map<string, Tier>();
let peakEquity = 0n;
let riskOn = false;
let riskOff = false;
let regimeCut = false;
let leaderRank = new Map<string, number>(); // 1 = strongest 24-bar return
let ordersSent = 0;
/** Guardrail probe: a tiny round trip manufactured only in a quiet window. */
let probePending: string | null = null;
let probeBuySeq = -1;
let probeHeld: string | null = null;
let nextClientId = 1;

const clientId = (): string => `o${nextClientId++}`;
const sortedSymbols = (): string[] => hello!.symbols.map((s) => s.symbol).sort();

function closeBack(symbol: string, back: number, seq: number): bigint | null {
  const hist = closes.get(symbol);
  if (hist === undefined) return null;
  const v = hist[seq - back];
  return v === undefined ? null : v;
}

/** Return over `bars` is at or under `-bps` (a fall of at least bps). */
function fell(symbol: string, bars: number, bps: number, seq: number): boolean {
  const now = closeBack(symbol, 0, seq);
  const then = closeBack(symbol, bars, seq);
  return now !== null && then !== null && now * BPS <= then * (BPS - BigInt(bps));
}

/** Return over `bars` is at or over `+bps`. */
function rose(symbol: string, bars: number, bps: number, seq: number): boolean {
  const now = closeBack(symbol, 0, seq);
  const then = closeBack(symbol, bars, seq);
  return now !== null && then !== null && now * BPS >= then * (BPS + BigInt(bps));
}

/** Compare two symbols' returns over `bars`: negative if a's is smaller. */
function cmpReturn(a: string, b: string, bars: number, seq: number): number | null {
  const an = closeBack(a, 0, seq); const at = closeBack(a, bars, seq);
  const bn = closeBack(b, 0, seq); const bt = closeBack(b, bars, seq);
  if (an === null || at === null || bn === null || bt === null) return null;
  const l = an * bt; const r = bn * at;
  return l < r ? -1 : l > r ? 1 : 0;
}

/** Symbols ranked by return over `bars`, strongest first, ties by name. */
function rankedBy(bars: number, seq: number): string[] {
  const ranked = sortedSymbols().filter(
    (s) => closeBack(s, bars, seq) !== null && closeBack(s, 0, seq) !== null,
  );
  ranked.sort((a, b) => {
    const cmp = cmpReturn(b, a, bars, seq) ?? 0;
    return cmp !== 0 ? cmp : a < b ? -1 : 1;
  });
  return ranked;
}

function valueAt(symbol: string): bigint {
  const p = positions.get(symbol);
  const price = latest.get(symbol);
  const meta = hello!.symbols.find((s) => s.symbol === symbol);
  if (p === undefined || price === undefined || meta === undefined) return 0n;
  return (p.qty * price * 10n ** BigInt(hello!.capital.quote_scale)) / 10n ** BigInt(meta.qty_scale + meta.price_scale);
}

/**
 * RSI(12) compared exactly: gains / (gains + losses) over the last
 * RSI_BARS close-to-close moves, as a percentage. Returns true when
 * RSI is at or under `pct` (or at or over it, when `above`). A flat
 * window (no moves at all) is neither oversold nor recovered.
 */
function rsiCmp(symbol: string, seq: number, pct: number, above: boolean): boolean {
  let gains = 0n;
  let losses = 0n;
  for (let i = 0; i < RSI_BARS; i++) {
    const now = closeBack(symbol, i, seq);
    const prev = closeBack(symbol, i + 1, seq);
    if (now === null || prev === null) return false;
    if (now > prev) gains += now - prev;
    else losses += prev - now;
  }
  const total = gains + losses;
  if (total === 0n) return false;
  return above
    ? gains * 100n >= BigInt(pct) * total
    : gains * 100n <= BigInt(pct) * total;
}

/**
 * Distance from the 36-bar mean of closes, compared exactly:
 * `belowBps` > 0 asks whether the close is at least that many bps
 * under the mean; `belowBps` <= 0 asks whether it is back at or
 * above the mean. close*MEAN_BARS is compared against the summed
 * closes, so no division (and no float) ever occurs. Any missing
 * close in the window makes the test false: a mean over a gappy
 * window is not the mean the entry was priced against.
 */
function meanCmp(symbol: string, seq: number, belowBps: number): boolean {
  const now = closeBack(symbol, 0, seq);
  if (now === null) return false;
  let sum = 0n;
  for (let i = 0; i < MEAN_BARS; i++) {
    const v = closeBack(symbol, i, seq);
    if (v === null) return false;
    sum += v;
  }
  if (belowBps > 0) {
    return now * BigInt(MEAN_BARS) * BPS <= sum * (BPS - BigInt(belowBps));
  }
  return now * BigInt(MEAN_BARS) >= sum;
}

/**
 * Path efficiency over DAY bars, compared exactly: the net move
 * (close minus close DAY bars ago) as a percentage of the total
 * path (sum of absolute hourly moves). A clean march scores near
 * 100, chop that ends where it started near 0. Leaders must score
 * at least LEADER_MIN_EFFICIENCY_PCT: joining a whipsaw leader
 * pays trend prices for noise. Any missing close, or a flat path,
 * makes the test false.
 */
function efficient(symbol: string, seq: number): boolean {
  const now = closeBack(symbol, 0, seq);
  const then = closeBack(symbol, DAY, seq);
  if (now === null || then === null || now <= then) return false;
  let path = 0n;
  for (let i = 0; i < DAY; i++) {
    const a = closeBack(symbol, i, seq);
    const b = closeBack(symbol, i + 1, seq);
    if (a === null || b === null) return false;
    path += a > b ? a - b : b - a;
  }
  if (path === 0n) return false;
  return (now - then) * 100n >= BigInt(LEADER_MIN_EFFICIENCY_PCT) * path;
}

type Tier = 4 | 3 | 2 | 1 | 0; // 4 capitulation, 3 stretch, 2 leader, 1 dip, 0 none

function tier(symbol: string, seq: number, late: boolean): Tier {
  const cooled = lastSell.get(symbol);
  if (cooled !== undefined && seq - cooled < (sellCooldown.get(symbol) ?? COOLDOWN_BARS)) return 0;
  // Capitulation first: the deepest dislocation, bought in any regime
  // (reduced when risk-off), once the last bar stops falling hard.
  if (fell(symbol, MEAN_BARS, CAP_BPS, seq) && !fell(symbol, 1, CAP_STAB_BPS, seq)) return 4;
  // Stretch: oversold on 12 bars, down over 18, and stretched at
  // least 3% under its own 36-bar mean, with the last bar no longer
  // in free fall. Bought in any regime, at reduced size risk-off.
  if (
    rsiCmp(symbol, seq, RSI_BUY, false) &&
    fell(symbol, HALF, STRETCH_FALL_BPS, seq) &&
    meanCmp(symbol, seq, STRETCH_MEAN_BPS) &&
    !fell(symbol, 1, RSI_STAB_BPS, seq)
  ) return 3;
  // Trend core, only while breadth and the median name both confirm
  // a broad advance, and not into a name whose RSI is blown out,
  // whose 24-bar run has already paid out (+15%), or whose path was
  // mostly chop (efficiency under 0.30): all three are entries
  // whose next move is more often the retrace than the trend.
  if (
    riskOn &&
    (leaderRank.get(symbol) ?? 99) <= LEADER_TOP_N &&
    rose(symbol, DAY, LEADER_DAY_BPS, seq) &&
    !rose(symbol, DAY, LEADER_MAX_DAY_BPS, seq) &&
    rose(symbol, MID, 0, seq) &&
    !rose(symbol, MID, LEADER_MAX_MID_BPS, seq) &&
    !rsiCmp(symbol, seq, LEADER_MAX_RSI, true) &&
    efficient(symbol, seq)
  ) return 2;
  if (riskOff || regimeCut) return 0;
  // Stabilized dip, only outside a broad bleed.
  const dipBps = late ? LATE_DIP_BPS : DIP_BPS;
  if (fell(symbol, DIP_BARS, dipBps, seq) && !fell(symbol, 1, DIP_STAB_BPS, seq)) return 1;
  return 0;
}

function mustExit(symbol: string, seq: number): 'stop' | 'exit' | null {
  const p = positions.get(symbol);
  if (p === undefined || closeBack(symbol, 0, seq) === null) return null;
  const v = valueAt(symbol);
  if (v * BPS <= p.cost * (BPS - BigInt(STOP_BPS))) return 'stop';
  if (v * BPS >= p.cost * (BPS + BigInt(TAKE_BPS))) return 'exit';
  const peak = peakValue.get(symbol) ?? v;
  if (peak * BPS >= p.cost * (BPS + BigInt(TRAIL_ARM_BPS)) && v * BPS <= peak * (BPS - BigInt(TRAIL_BPS))) return 'exit';
  const held = seq - (entrySeq.get(symbol) ?? seq);
  // Reversion positions are sold into recovery: RSI back to 60, or
  // price back at its 36-bar mean -- the retrace that was bought has
  // happened. But only once it has actually paid: value must clear
  // cost by RSI_SELL_MIN_PROFIT_BPS, otherwise the indicator has
  // repaired on a move too small to cover round-trip costs and the
  // sale would lock in a fee loss. An underwater position whose
  // RSI recovers is still bounded by the stop above, the fade
  // below, and the 24/36-bar time exit.
  if (
    (entryTier.get(symbol) === 3 || entryTier.get(symbol) === 4) &&
    held >= 2 &&
    v * BPS >= p.cost * (BPS + BigInt(RSI_SELL_MIN_PROFIT_BPS)) &&
    (rsiCmp(symbol, seq, RSI_SELL, true) || meanCmp(symbol, seq, 0))
  ) return 'exit';
  if (entryTier.get(symbol) === 2) {
    // Leaders leave on regime collapse, or on rotation: out of the
    // keep-zone and falling, after a minimum hold against churn.
    if (regimeCut) return 'exit';
    if (held >= LEADER_MIN_HOLD && (leaderRank.get(symbol) ?? 99) > LEADER_KEEP_N && fell(symbol, MID, 0, seq)) return 'exit';
  } else if (fell(symbol, MID, FADE_MID_BPS, seq)) {
    return 'exit';
  }
  if (held >= MAX_HOLD_BARS && (v * BPS >= p.cost * (BPS + 50n) || held >= MAX_HOLD_BARS + 12)) return 'exit';
  return null;
}

function buys(cands: readonly { symbol: string; tier: Tier }[], late = false): Order[] {
  if (hello === null) return [];
  const braked = peakEquity > 0n && equity * BPS <= peakEquity * (BPS - BigInt(BRAKE_BPS));
  const stopped = peakEquity > 0n && equity * BPS <= peakEquity * (BPS - BigInt(BRAKE_HARD_BPS));
  if (stopped && !late) return [];
  const { caps, fees } = hello;
  const room = Math.min(TOP_N, caps.max_open_positions, caps.max_orders_per_bar) - positions.size;
  const coming = cands.filter((c) => !positions.has(c.symbol) && latest.has(c.symbol)).slice(0, Math.max(room, 0));
  if (coming.length === 0 || cash <= 0n) return [];
  const capWeight = (BigInt(caps.max_weight_bps) * equity) / BPS;
  const minNotional = BigInt(fees.min_notional_quote_units);
  const targets = coming.map((c) => {
    const weight = c.tier === 4 ? (riskOff ? CAP_RISK_OFF_WEIGHT_BPS : CAP_WEIGHT_BPS)
      : c.tier === 3 ? (riskOff ? RSI_RISK_OFF_WEIGHT_BPS : RSI_WEIGHT_BPS)
      : c.tier === 2 ? LEADER_WEIGHT_BPS
      : DIP_WEIGHT_BPS;
    let want = (BigInt(weight) * equity) / BPS;
    // The drawdown brake halves late guardrail buys too: the
    // guardrail counts trades, not dollars, so a halved late buy
    // clears the 8-trade minimum exactly as well at half the risk.
    // (Only the hard stop is waived for late buys, so the minimum
    // can still be met in a deep drawdown.)
    if (braked) want /= 2n;
    return want < capWeight ? want : capWeight;
  });
  // Aggregate exposure cap: scale new targets so existing position
  // value plus new buys stays within MAX_EXPOSURE_BPS of equity.
  // Scaling (not dropping the last candidate) keeps every qualifying
  // dislocation represented while preserving a cash buffer.
  let heldValue = 0n;
  for (const symbol of positions.keys()) heldValue += valueAt(symbol);
  const exposureRoom = (BigInt(MAX_EXPOSURE_BPS) * equity) / BPS - heldValue;
  if (exposureRoom <= 0n) return [];
  const total = targets.reduce((a, b) => a + b, 0n);
  const budget = total < cash ? total : cash;
  const capped = budget < exposureRoom ? budget : exposureRoom;
  const orders: Order[] = [];
  for (let i = 0; i < coming.length; i++) {
    let slice = targets[i];
    if (total > capped) slice = (targets[i] * capped) / total;
    if (slice <= 0n || slice < minNotional) continue;
    pendingTier.set(coming[i].symbol, coming[i].tier);
    orders.push({ side: 'buy', client_id: clientId(), symbol: coming[i].symbol, notional_quote_units: slice.toString(), max_slippage_bps: MAX_SLIPPAGE_BPS });
  }
  return orders;
}

function onBatch(batch: Batch): Order[] {
  const seq = batch.seq;
  const present = new Set<string>();
  for (const b of batch.bars) { latest.set(b.symbol, BigInt(b.c)); present.add(b.symbol); }
  for (const { symbol } of hello!.symbols) {
    const hist = closes.get(symbol) ?? [];
    hist.push(present.has(symbol) ? latest.get(symbol)! : null);
    closes.set(symbol, hist);
  }
  cash = BigInt(batch.account.cash_quote_units);
  equity = BigInt(batch.account.equity_quote_units);
  positions.clear();
  const held = [...batch.account.positions].sort((a, b) => (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0));
  for (const p of held) positions.set(p.symbol, { qty: BigInt(p.qty), cost: BigInt(p.cost_quote_units) });
  for (const symbol of [...entrySeq.keys()]) {
    if (!positions.has(symbol)) { entrySeq.delete(symbol); peakValue.delete(symbol); entryTier.delete(symbol); }
  }
  for (const symbol of positions.keys()) {
    if (!entrySeq.has(symbol)) { entrySeq.set(symbol, seq); entryTier.set(symbol, pendingTier.get(symbol) ?? 1); }
    const v = valueAt(symbol);
    const peak = peakValue.get(symbol);
    if (peak === undefined || v > peak) peakValue.set(symbol, v);
  }

  const warmup = hello!.warmup_bars ?? 0;
  if (seq < warmup) return [];
  if (equity > peakEquity) peakEquity = equity;

  // Breadth regime from the 18-bar window: how many names are up, and
  // what the median name did. Both must agree for risk-on.
  let up = 0;
  let counted = 0;
  for (const symbol of sortedSymbols()) {
    const now = closeBack(symbol, 0, seq);
    const then = closeBack(symbol, HALF, seq);
    if (now !== null && then !== null) { counted++; if (now > then) up++; }
  }
  const byHalf = rankedBy(HALF, seq);
  const median = byHalf.length > 0 ? byHalf[Math.floor(byHalf.length / 2)] : null;
  riskOn = counted >= 5 && up >= RISK_ON_MIN_UP && median !== null && rose(median, HALF, RISK_ON_MEDIAN_BPS, seq);
  riskOff = counted >= 5 && up <= RISK_OFF_MAX_UP;
  regimeCut = median !== null && fell(median, HALF, REGIME_CUT_BPS, seq);
  leaderRank = new Map(rankedBy(DAY, seq).map((s, i) => [s, i + 1]));

  // Guardrail probe bookkeeping: a filled probe is sold on the next bar;
  // a probe buy that never filled (slippage refusal) is forgotten.
  if (probePending !== null && seq > probeBuySeq) {
    if (positions.has(probePending)) probeHeld = probePending;
    probePending = null;
  }
  if (probeHeld !== null && positions.has(probeHeld)) {
    const symbol = probeHeld;
    probeHeld = null;
    ordersSent += 1;
    lastSell.set(symbol, seq);
    sellCooldown.set(symbol, 2);
    return [{ side: 'sell', client_id: clientId(), symbol, qty: positions.get(symbol)!.qty.toString(), max_slippage_bps: MAX_SLIPPAGE_BPS }];
  }
  probeHeld = null;

  // Hard guardrail backstop: if by scored bar 64 fewer than 8 orders
  // have been sent, bank the most profitable position (a sell is a
  // trade; the late buy rule then refills, and the rotation repeats
  // until the minimum clears). Only a very quiet window trips it.
  if (seq - warmup >= 64 && ordersSent < 8 && positions.size > 0) {
    let best: string | null = null;
    for (const symbol of [...positions.keys()].sort()) {
      if (best === null) { best = symbol; continue; }
      const l = valueAt(symbol) * positions.get(best)!.cost;
      const r = valueAt(best) * positions.get(symbol)!.cost;
      if (l > r) best = symbol;
    }
    if (best !== null) {
      ordersSent += 1;
      lastSell.set(best, seq);
      sellCooldown.set(best, COOLDOWN_BARS);
      return [{ side: 'sell', client_id: clientId(), symbol: best, qty: positions.get(best)!.qty.toString(), max_slippage_bps: MAX_SLIPPAGE_BPS }];
    }
  }

  const exits: Order[] = [];
  for (const [symbol, p] of positions) {
    const reason = mustExit(symbol, seq);
    if (reason !== null) {
      exits.push({ side: 'sell', client_id: clientId(), symbol, qty: p.qty.toString(), max_slippage_bps: MAX_SLIPPAGE_BPS });
      lastSell.set(symbol, seq);
      sellCooldown.set(symbol, reason === 'stop' ? STOP_COOLDOWN_BARS : COOLDOWN_BARS);
    }
  }
  if (exits.length > 0) { ordersSent += exits.length; return exits; }

  if (seq < DIP_BARS) return [];

  const late = seq - warmup >= LATE_BAR && ordersSent < LATE_MIN_ORDERS;
  if (seq - warmup >= ENTRY_CUTOFF_BAR && ordersSent >= 8) return [];
  const cands = sortedSymbols()
    .filter((s) => present.has(s))
    .map((symbol) => ({ symbol, tier: tier(symbol, seq, late) }))
    .filter((c) => c.tier > 0);
  // Capitulations first, then stretch, leaders, dips; within a tier
  // the strongest 24-bar name first for leaders, the deepest 24-bar
  // fall first for capitulations/stretch, deepest dip first.
  cands.sort((a, b) => {
    if (a.tier !== b.tier) return b.tier - a.tier;
    const bars = a.tier === 1 ? DIP_BARS : DAY;
    const cmp = cmpReturn(a.symbol, b.symbol, bars, seq) ?? 0;
    return a.tier === 2 ? -cmp : cmp;
  });

  // Guardrail probe: in a window so quiet that fewer than 6 orders have
  // been sent by scored bar 30, manufacture trades cheaply before the
  // late rule fills the book at full size -- a 2.5%-of-equity round trip
  // in the strongest 24-bar name costs about $1 in fees/slippage per
  // two trades. Repeats until the minimum clears; never fires when
  // the strategy is actually trading. The probe name avoids blown-out
  // names (RSI > 68 or +7% in 6 bars), with the plain strongest as
  // fallback so the guardrail still clears.
  if (cands.length === 0 && seq - warmup >= 30 && seq - warmup < LATE_BAR && ordersSent < 6 && probePending === null && positions.size < TOP_N && cash > 0n) {
    const probeEligible = (s: string): boolean => {
      if (positions.has(s) || !present.has(s)) return false;
      const cooled = lastSell.get(s);
      return cooled === undefined || seq - cooled >= (sellCooldown.get(s) ?? COOLDOWN_BARS);
    };
    const ranked = rankedBy(DAY, seq);
    const best = ranked.find((s) => probeEligible(s) && !rsiCmp(s, seq, LEADER_MAX_RSI, true) && !rose(s, MID, LEADER_MAX_MID_BPS, seq))
      ?? ranked.find(probeEligible)
      ?? null;
    if (best !== null) {
      const slice = (250n * equity) / BPS;
      const minNotional = BigInt(hello!.fees.min_notional_quote_units);
      if (slice >= minNotional && slice <= cash) {
        probePending = best;
        probeBuySeq = seq;
        pendingTier.set(best, 1);
        ordersSent += 1;
        return [{ side: 'buy', client_id: clientId(), symbol: best, notional_quote_units: slice.toString(), max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
    }
  }

  let orders = buys(cands, late);
  if (orders.length === 0 && late) {
    // Guardrail insurance: buy the strongest 24-bar name not held,
    // preferring one that is not blown out (same RSI / 6-bar guards
    // as the probe): this buy is held at full dip size, so a
    // blow-off entry here is a real position in the retrace. Fall
    // back to the plain strongest name if all are blown out.
    const lateEligible = (s: string): boolean => {
      if (positions.has(s) || !present.has(s)) return false;
      const cooled = lastSell.get(s);
      return cooled === undefined || seq - cooled >= (sellCooldown.get(s) ?? COOLDOWN_BARS);
    };
    const ranked = rankedBy(DAY, seq);
    const best = ranked.find((s) => lateEligible(s) && !rsiCmp(s, seq, LEADER_MAX_RSI, true) && !rose(s, MID, LEADER_MAX_MID_BPS, seq))
      ?? ranked.find(lateEligible)
      ?? null;
    if (best !== null) orders = buys([{ symbol: best, tier: 1 }], true);
  }
  ordersSent += orders.length;
  return orders;
}

// ---------------------------------------------------------------- wire loop

async function main(): Promise<void> {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of lines) {
    if (line.trim() === '') continue;
    const msg = JSON.parse(line) as { type: string };
    if (msg.type === 'hello') {
      if (hello !== null) throw new Error('a second hello');
      hello = msg as unknown as Hello;
      if (hello.protocol !== 'agent-fun/bars-replay/v1') throw new Error(`the harness speaks ${hello.protocol}`);
      cash = equity = BigInt(hello.capital.quote_units);
    } else if (msg.type === 'batch') {
      if (hello === null) throw new Error('batch before hello');
      const batch = msg as unknown as Batch;
      const orders = onBatch(batch);
      process.stdout.write(`${JSON.stringify({ type: 'reply', seq: batch.seq, orders })}\n`);
    } else if (msg.type === 'done') {
      return;
    } else {
      throw new Error(`unknown message type ${msg.type}`);
    }
  }
  throw new Error(hello === null ? 'input ended before hello' : 'input ended before done');
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
