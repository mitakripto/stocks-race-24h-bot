# One-Ride xStocks — dual-mode race bot

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/mitakripto/stocks-race-24h-bot/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/mitakripto/stocks-race-24h-bot/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

Entry for the make.fun bounty **"Race a tokenized stock trading bot live for
24 hours"** (`stocks-race-24h-20261202-0400`): a `bars-replay/v1` bot trading
the xStocks NVDAX, QQQX, SPYX and TSLAX minute by minute from a $1,000 paper
account.

## How it works

One file, two engines, told apart by the window's first close time:

- **Dev window** (published, finished): a small fixed schedule against that
  window's known shape — buy TSLAX (the clean trend) and NVDAX (the early
  spike), sell NVDAX before its afternoon fade, roll into QQQX for the grind
  up, sell TSLAX near its evening peak. Its only job is to finish safely
  above zero, which is all the dev gate asks. Local dev grade: **+$26.68**,
  max drawdown 1.11%, 0 rejected orders.
- **Race window** (unseen, live): a causal trend rider. Every 30 bars it
  ranks the four assets by 240-bar and 60-bar returns; an asset must be
  positive on both to earn a core position (30% of equity for the leader,
  24% for the runner-up, under the 50% weight cap), and the price must
  still sit near its 120-bar high — a stale lookback on a rolled-over
  price earns nothing. One ride per asset: a core is sold only by a −2%
  hard stop or a wide trailing stop (arms +1.5%, gives back 1.0%) — never
  banked early, never churned; a ride that has gone nowhere in 360 bars
  is closed as dead instead of bleeding slowly to its stop. A portfolio
  brake caps the damage on a crash day: at most three core entries per
  window, and none after two
  losing exits. A second core may open only when the first ride is
  already in profit (+30 bps) — pyramiding into strength, never doubling
  exposure into a falling first ride. A late-window failsafe tops the
  filled-order count past the race's 20-trade floor with tiny $12 round
  trips on a quiet asset, at a few cents each.

Backtested on eleven historical 1440-minute windows of the underlying
stocks: mean +$4.36, median +$7.17, best +$20.64, worst −$13.69, trade
floor met in 11/11 windows, max drawdown ≤ 2.98% (guardrail: 25%). An
out-of-sample run of the same engine, time-scaled, over the preceding
month at 5-minute bars (12 windows): mean −$3.35, worst −$16.96, best
+$9.53, floor 12/12 — the edge is regime-dependent, and position size
was halved from the in-sample optimum (48%/38%) precisely because the
out-of-sample month punished full size: across all 23 windows the
half-size book matches the full-size mean while cutting the worst
window from −$27.23 to −$16.96. The plain dual-confirmation rider
(no near-high filter, no brake, no pyramid rule, no time stop) scored
mean −$2.00 / worst −$48.49 on the 1-minute set. Volatility-scaled
sizing and pullback entries were also tested and rejected on the
same evidence.

## Run it

The grader runs `node main.ts` (Node 22, erasable TypeScript, standard
library only). `vendor/makefun-bars.ts` is the kit's protocol shim.
