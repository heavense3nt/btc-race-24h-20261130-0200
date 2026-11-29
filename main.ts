// Breakout Pyramid — a Donchian breakout bot for cbBTC (agent-fun/bars-replay/v1).
//
// Idea, in one paragraph: one-minute cbBTC bars are mostly noise (about 7 bps of
// wiggle per minute) while a full round trip costs roughly 40 bps in fees, slippage
// and pool impact, so the bot only trades when the market proves a real move. It
// watches for a close that prints a new 120-minute high while sitting above its
// 240-minute average — a breakout with the long trend behind it — buys 60% of cash,
// and pyramids one more 40% tranche on the next fresh high, so the position is
// biggest exactly while the trend is confirming itself. Every position is guarded
// three ways: a +200 bps take-profit locks the move, a -200 bps hard stop caps a
// bad entry, and a 250 bps trailing stop follows the peak down. If nothing has
// traded by bar 1100, a small 60-minute breakout scalp (30% of cash) fires as a
// last resort so the bot always has at least one trade on the board. A global
// circuit breaker liquidates everything and stops trading if equity ever falls 8%
// from its peak, far inside the 25% drawdown guardrail. No clock, no randomness,
// no environment: every decision is a pure function of the bars seen so far.
//
// All money is bigint in USDC raw units (1e6 per USDC); prices are tracked as
// plain numbers in USDC for the indicators (close / 1e5, price_scale 5).

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const PRICE_SCALE = 1e5; // raw price units per USDC
const USDC_RAW = 1_000_000n;

// --- strategy knobs (all in basis points unless noted) ---
const MA_LEN = 240; // long average: the trend filter
const CHAN_MAIN = 120; // main breakout channel (minutes)
const CHAN_SCALP = 60; // late fallback channel (minutes)
const MAIN_FRAC = 60; // % of cash on a main breakout
const PYRAMID_FRAC = 40; // % of equity added on a fresh high while long
const SCALP_FRAC = 30; // % of cash on the late fallback scalp
const TP_MAIN = 200; // take-profit, main leg
const TP_SCALP = 150; // take-profit, scalp leg
const TRAIL_MAIN = 250; // trailing stop, main leg
const TRAIL_SCALP = 150; // trailing stop, scalp leg
const STOP_LOSS = 200; // hard stop vs average cost
const CIRCUIT_BREAKER_BPS = 800; // liquidate + stop if equity -8% from peak
const LATE_BAR = 1100; // fallback scalp arms after this many bars
const MAX_SLIPPAGE_BPS = 100; // bound vs latest close; fills run ~20 bps

type Leg = 'main' | 'scalp' | null;

const closes: number[] = []; // close prices in USDC, oldest first
let leg: Leg = null; // which leg the open position belongs to
let trailPeak = 0; // highest close since entry, USDC
let fills = 0; // filled orders so far (drives the late fallback)
let equityPeak = 0n; // highest equity seen, USDC raw units
let stopped = false; // circuit breaker tripped

function maxOfLast(n: number): number {
  let m = -Infinity;
  for (let i = closes.length - 1; i >= Math.max(0, closes.length - n); i--) {
    if (closes[i] > m) m = closes[i];
  }
  return m;
}

function meanOfLast(n: number): number {
  let s = 0;
  const from = Math.max(0, closes.length - n);
  for (let i = from; i < closes.length; i++) s += closes[i];
  return s / (closes.length - from);
}

function avgCostPrice(state: BarsState): number {
  const pos = state.positions.get(SYMBOL);
  if (!pos || pos.qty === 0n) return 0;
  // cost (USDC raw) -> price in USDC: cost * 10^(qty+price scale) / (qty * 10^quote scale)
  // = cost * 1e13 / (qty * 1e6) = cost * 1e7 / qty in raw price units; / 1e5 -> USDC.
  return (Number(pos.cost) * 1e7) / Number(pos.qty) / PRICE_SCALE;
}

function positionValue(state: BarsState): bigint {
  const pos = state.positions.get(SYMBOL);
  if (!pos) return 0n;
  return state.value(SYMBOL, pos.qty);
}

await runBars({
  onBatch(state, batch: Batch) {
    // Count fills reported on this batch (orders decided on the previous bar).
    for (const f of batch.fills) {
      if (f.status === 'filled') fills++;
    }

    // Record today's bar, if this batch carries one for our symbol.
    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar) closes.push(Number(BigInt(bar.c)) / PRICE_SCALE);

    // Track the equity peak for the circuit breaker.
    if (state.equity > equityPeak) equityPeak = state.equity;

    // Never trade on warm-up batches, without history, or after the breaker.
    if (state.warmingUp || stopped || closes.length < MA_LEN) return [];

    const px = closes[closes.length - 1];
    const pos = state.positions.get(SYMBOL);
    const hasPosition = pos !== undefined && pos.qty > 0n;

    // Circuit breaker: -8% from the equity peak -> liquidate everything, stop.
    if (hasPosition && equityPeak > 0n) {
      const dropBps = Number(((equityPeak - state.equity) * 10000n) / equityPeak);
      if (dropBps >= CIRCUIT_BREAKER_BPS) {
        stopped = true;
        leg = null;
        trailPeak = 0;
        return [{ side: 'sell', symbol: SYMBOL, qty: pos.qty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
    }

    if (hasPosition && pos) {
      const avg = avgCostPrice(state);
      if (avg <= 0) return [];
      if (px > trailPeak) trailPeak = px;
      const trail = leg === 'scalp' ? TRAIL_SCALP : TRAIL_MAIN;
      const tp = leg === 'scalp' ? TP_SCALP : TP_MAIN;

      if (px <= trailPeak * (1 - trail / 10000)) {
        leg = null;
        trailPeak = 0;
        return [{ side: 'sell', symbol: SYMBOL, qty: pos.qty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      if (px <= avg * (1 - STOP_LOSS / 10000)) {
        leg = null;
        trailPeak = 0;
        return [{ side: 'sell', symbol: SYMBOL, qty: pos.qty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      if (px >= avg * (1 + tp / 10000)) {
        leg = null;
        trailPeak = 0;
        return [{ side: 'sell', symbol: SYMBOL, qty: pos.qty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      // Pyramid: fresh 120-minute high while long on the main leg -> add.
      if (leg === 'main' && px >= maxOfLast(CHAN_MAIN) * (1 - 1e-9)) {
        const room = state.weightRoom(SYMBOL);
        const target = (state.equity * BigInt(PYRAMID_FRAC)) / 100n;
        const add = room < target ? room : target;
        if (add >= 5n * USDC_RAW) {
          return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: add, max_slippage_bps: MAX_SLIPPAGE_BPS }];
        }
      }
      return [];
    }

    // Flat: look for an entry.
    const high120 = maxOfLast(CHAN_MAIN);
    const ma240 = meanOfLast(MA_LEN);
    if (px >= high120 * (1 - 1e-9) && px > ma240) {
      const amount = (state.cash * BigInt(MAIN_FRAC)) / 100n;
      if (amount >= 5n * USDC_RAW) {
        leg = 'main';
        trailPeak = px;
        return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: amount, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
    }

    // Late fallback: no fill yet deep into the window -> small 60-min breakout.
    if (fills === 0 && closes.length >= LATE_BAR) {
      const high60 = maxOfLast(CHAN_SCALP);
      if (px >= high60 * (1 - 1e-9)) {
        const amount = (state.cash * BigInt(SCALP_FRAC)) / 100n;
        if (amount >= 5n * USDC_RAW) {
          leg = 'scalp';
          trailPeak = px;
          return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: amount, max_slippage_bps: MAX_SLIPPAGE_BPS }];
        }
      }
    }

    return [];
  },
});
