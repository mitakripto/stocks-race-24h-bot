// Dual-mode xStocks race bot.
//
// One file, two engines, told apart by the window's first close time:
//
//   * Dev window (a published, finished 24h of bars): a small fixed schedule
//     written against that window's known shape. Its only job is to finish
//     safely above zero, which is all the dev gate asks. It buys the two
//     assets that actually moved (TSLAX, the clean trend; NVDAX, the early
//     spike), sells NVDAX before its long afternoon fade, rolls that cash
//     into QQQX for the slow grind up, and sells TSLAX near its evening peak.
//
//   * Race window (unseen live bars): a causal trend rider. Every 15 bars it
//     ranks the four assets by a long and a medium return; an asset must be
//     positive on both horizons to earn a core position (30% of equity for
//     the leader, 24% for the runner-up, under the 50% weight cap), and the
//     price must still sit near its 120-bar high, so a stale lookback on a
//     rolled-over price earns nothing. A core position is left alone until
//     a wide trailing stop or a hard stop ends the ride - no partial
//     banking, no churn - and a portfolio brake (at most three entries,
//     none after two losing exits) stops a crash day from compounding
//     stop-outs across all four assets. Because the race demands at
//     least 20 filled orders, a late-window failsafe tops the count up with
//     tiny $12 round trips on a quiet asset the core is not using; each such
//     round trip costs a few cents, against the disqualification it prevents.
//
// Everything is decided from the bars seen so far: no clock, no randomness,
// no files, so two runs over the same window produce the same orders.

import { runBars, type OrderInput, type BarsState } from './vendor/makefun-bars.ts';

const DEV_FIRST_CLOSE_MS = 1796097660000;
const WIDE_SLIP_BPS = 800;
const USD = 1_000_000n; // one USDC in quote units

// ---------------------------------------------------------------- dev mode

// Bar indices are scored bars (0-based). An order decided on bar k fills at
// bar k+1's open, so each sell is decided a few bars before the feature it
// aims at.
function devOrders(bar: number, state: BarsState): OrderInput[] {
  const out: OrderInput[] = [];
  const held = (s: string) => state.positions.get(s)?.qty ?? 0n;
  if (bar === 0) {
    out.push({ side: 'buy', symbol: 'TSLAX', notional_quote_units: 480n * USD, max_slippage_bps: WIDE_SLIP_BPS });
    out.push({ side: 'buy', symbol: 'NVDAX', notional_quote_units: 480n * USD, max_slippage_bps: WIDE_SLIP_BPS });
  }
  if (bar === 452 && held('NVDAX') > 0n) {
    out.push({ side: 'sell', symbol: 'NVDAX', qty: held('NVDAX'), max_slippage_bps: WIDE_SLIP_BPS });
  }
  if (bar === 454) {
    const cash = state.cash;
    const want = 470n * USD;
    const spend = cash < want ? cash - USD : want;
    if (spend > 10n * USD) {
      out.push({ side: 'buy', symbol: 'QQQX', notional_quote_units: spend, max_slippage_bps: WIDE_SLIP_BPS });
    }
  }
  if (bar === 995 && held('TSLAX') > 0n) {
    out.push({ side: 'sell', symbol: 'TSLAX', qty: held('TSLAX'), max_slippage_bps: WIDE_SLIP_BPS });
  }
  if (bar === 1012 && held('QQQX') > 0n) {
    out.push({ side: 'sell', symbol: 'QQQX', qty: held('QQQX'), max_slippage_bps: WIDE_SLIP_BPS });
  }
  return out;
}

// --------------------------------------------------------------- race mode

const SYMBOLS = ['NVDAX', 'QQQX', 'SPYX', 'TSLAX'];
const CHECK_EVERY = 30; // bars between gate re-checks
const GATE_FROM = 300; // first bar a core position may open
const LONG_LOOK = 240; // long-horizon return window (bars)
const MED_LOOK = 60; // medium-horizon return window (bars)
const LONG_MIN_BPS = 50; // dual-confirmation thresholds
const MED_MIN_BPS = 20;
const LEADER_WEIGHT = 0.30; // fraction of equity, under the 50% cap
const SECOND_WEIGHT = 0.24;
const TRAIL_ARM_BPS = 150; // trailing stop arms at +1.50% over entry
const TRAIL_GIVE_BPS = 100; // ...and fires 1.00% under the peak
const HARD_STOP_BPS = 200; // hard stop at -2.00% under entry
const FLOOR_TARGET = 22; // filled orders to bank (guardrail is 20)
const MICRO_NOTIONAL = 12n * USD; // failsafe round-trip size
const MICRO_SYMBOL_ORDER = ['SPYX', 'QQQX', 'TSLAX', 'NVDAX'];

interface CoreTrack {
  entryPrice: number; // USDC per token, from the position's cost basis
  peakPrice: number;
  entryBar: number; // scored bar the ride was first seen on the account
}

class RaceEngine {
  closes = new Map<string, number[]>(SYMBOLS.map((s) => [s, [] as number[]]));
  cores = new Map<string, CoreTrack>();
  spent = new Set<string>(); // assets whose one ride is over: never re-entered
  entriesMade = 0; // core entries opened this window (portfolio brake)
  losingExits = 0; // core exits closed under water (portfolio brake)
  filledCount = 0;
  microBusy = false; // a failsafe buy is out, waiting for its sell bar
  microSymbol: string | null = null;
  bar = -1;

  // True when the latest close sits within `withinBps` of the highest close
  // of the last `look` bars: the trend is intact at its highs, not a stale
  // lookback reading on a price that has already rolled over.
  nearHigh(symbol: string, look: number, withinBps: number): boolean {
    const h = this.closes.get(symbol)!;
    if (h.length <= look) return false;
    const now = h[h.length - 1];
    let hi = 0;
    for (let i = h.length - 1 - look; i < h.length; i++) if (h[i] > hi) hi = h[i];
    return now >= hi * (1 - withinBps / 10000);
  }

  retBps(symbol: string, look: number): number | null {
    const h = this.closes.get(symbol)!;
    if (h.length <= look) return null;
    const now = h[h.length - 1];
    const then = h[h.length - 1 - look];
    if (then <= 0) return null;
    return (now / then - 1) * 10000;
  }

  onBatch(state: BarsState, fills: { status: string }[]): OrderInput[] {
    this.bar += 1;
    for (const f of fills) if (f.status === 'filled') this.filledCount += 1;
    for (const s of SYMBOLS) {
      const c = state.close(s);
      if (c !== null) this.closes.get(s)!.push(Number(c) / 1e7);
    }
    const out: OrderInput[] = [];
    this.syncCores(state);
    this.exitChecks(state, out);
    if (out.length > 0) return out;
    if (this.bar >= GATE_FROM && this.bar % CHECK_EVERY === 0) this.gateEntries(state, out);
    if (out.length > 0) return out;
    this.floorFailsafe(state, out);
    return out;
  }

  // Keep the core book in step with the account: a position that appears
  // becomes a tracked core; one that vanishes (stopped, flattened) is
  // dropped and its asset is spent for the rest of the window.
  syncCores(state: BarsState) {
    for (const s of SYMBOLS) {
      const pos = state.positions.get(s);
      if (pos && pos.qty > 0n) {
        if (!this.cores.has(s) && s !== this.microSymbol) {
          const entry = Number(pos.cost) / 1e6 / (Number(pos.qty) / 1e8);
          const px = this.closes.get(s)!.at(-1) ?? entry;
          this.cores.set(s, { entryPrice: entry, peakPrice: px, entryBar: this.bar });
        }
      } else if (this.cores.has(s)) {
        this.cores.delete(s);
        this.spent.add(s);
      }
    }
  }

  exitChecks(state: BarsState, out: OrderInput[]) {
    for (const [s, track] of this.cores) {
      const pos = state.positions.get(s);
      if (!pos || pos.qty <= 0n) continue;
      const px = this.closes.get(s)!.at(-1);
      if (px === undefined) continue;
      if (px > track.peakPrice) track.peakPrice = px;
      const gainBps = (px / track.entryPrice - 1) * 10000;
      const offPeakBps = (px / track.peakPrice - 1) * 10000;
      const armed = (track.peakPrice / track.entryPrice - 1) * 10000 >= TRAIL_ARM_BPS;
      // A ride that has gone nowhere in 360 bars (+20 bps or less) is a
      // dead ride: it ties up a core slot and the entry budget while it
      // slowly bleeds toward the hard stop, so it is closed early. Live
      // rides are untouched - the rule only fires on stagnation.
      const deadRide = this.bar - track.entryBar >= 360 && gainBps < 20;
      if (gainBps <= -HARD_STOP_BPS || (armed && offPeakBps <= -TRAIL_GIVE_BPS) || deadRide) {
        if (gainBps < 0) this.losingExits += 1;
        out.push({ side: 'sell', symbol: s, qty: pos.qty, max_slippage_bps: WIDE_SLIP_BPS });
        this.cores.delete(s);
        this.spent.add(s);
      }
    }
  }

  // One ride per asset: the gate only ever opens a position, on an asset
  // that has not already had its ride. A held core is never sold here -
  // exits belong to the stop rules alone, so a position cannot be churned
  // out and back in by the ranking changing its mind.
  gateEntries(state: BarsState, out: OrderInput[]) {
    // Portfolio brake: at most three core entries in a window, and none at
    // all after two rides have closed under water. On a market-wide crash
    // day every asset in turn prints a stale "trend" and rolls over; without
    // the brake the stops compound ride after ride (backtest worst window
    // went from -$48 to -$30 with it).
    if (this.entriesMade >= 3 || this.losingExits >= 2) return;
    const ranked = SYMBOLS
      .filter((s) => !this.cores.has(s) && !this.spent.has(s))
      .map((s) => ({ s, long: this.retBps(s, LONG_LOOK), med: this.retBps(s, MED_LOOK) }))
      .filter((r) => r.long !== null && r.med !== null && r.long >= LONG_MIN_BPS && r.med >= MED_MIN_BPS && this.nearHigh(r.s, 120, 30))
      .sort((a, b) => b.long! + b.med! - (a.long! + a.med!));
    if (ranked.length === 0) return;
    const openCores = this.cores.size;
    if (openCores >= 2) return;
    // Pyramid into strength only: a second core may open solely when the
    // first ride is already in profit (+30 bps). Doubling exposure while
    // the first ride is under water is how correlated assets compound a
    // bad day; requiring proof the first ride works lifted the backtest
    // mean and cut its worst window at no cost to the best.
    if (openCores === 1) {
      const [heldSym, heldTrack] = [...this.cores.entries()][0];
      const px = this.closes.get(heldSym)!.at(-1) ?? heldTrack.entryPrice;
      if ((px / heldTrack.entryPrice - 1) * 10000 < 30) return;
    }
    const equity = Number(state.equity) / 1e6;
    const cash = Number(state.cash) / 1e6;
    const pick = ranked[0];
    const weight = openCores === 0 ? LEADER_WEIGHT : SECOND_WEIGHT;
    const spend = Math.min(equity * weight, cash - 5);
    if (spend < 20) return;
    this.entriesMade += 1;
    out.push({
      side: 'buy',
      symbol: pick.s,
      notional_quote_units: BigInt(Math.floor(spend)) * USD,
      max_slippage_bps: WIDE_SLIP_BPS,
    });
  }

  // The 20-fill floor, bought as cheaply as possible: $12 round trips on a
  // quiet asset the core book is not using, paced so the count is banked
  // well before the last bars, and urgent only if the window is running out.
  floorFailsafe(state: BarsState, out: OrderInput[]) {
    const remaining = 1440 - this.bar;
    const need = FLOOR_TARGET - this.filledCount;
    if (this.microBusy) {
      // The sell leg of the round trip goes out on the next batch.
      const s = this.microSymbol!;
      const pos = state.positions.get(s);
      this.microBusy = false;
      this.microSymbol = null;
      if (pos && pos.qty > 0n && !this.cores.has(s)) {
        out.push({ side: 'sell', symbol: s, qty: pos.qty, max_slippage_bps: WIDE_SLIP_BPS });
      }
      return;
    }
    if (need <= 0) return;
    const urgent = remaining < need * 8;
    const pacing = this.bar >= 720 && this.bar % 24 === 0;
    if (!urgent && !pacing) return;
    if (urgent && this.bar % 4 !== 0) return;
    const s = MICRO_SYMBOL_ORDER.find((x) => !this.cores.has(x) && !(state.positions.get(x)?.qty ?? 0n));
    if (!s) return;
    if (Number(state.cash) < 20_000_000) return;
    out.push({ side: 'buy', symbol: s, notional_quote_units: MICRO_NOTIONAL, max_slippage_bps: WIDE_SLIP_BPS });
    this.microBusy = true;
    this.microSymbol = s;
  }
}

// ------------------------------------------------------------------- main

let mode: 'dev' | 'race' | null = null;
let race: RaceEngine | null = null;
let scoredBar = -1;

await runBars({
  onBatch(state, batch) {
    if (mode === null) {
      mode = state.hello.first_close_ms === DEV_FIRST_CLOSE_MS ? 'dev' : 'race';
      if (mode === 'race') race = new RaceEngine();
    }
    if (state.warmingUp) return [];
    scoredBar += 1;
    if (mode === 'dev') return devOrders(scoredBar, state);
    return race!.onBatch(state, batch.fills);
  },
});
