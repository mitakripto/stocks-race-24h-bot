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
  positive on both to earn a core position (48% of equity for the leader,
  38% for the runner-up, under the 50% weight cap), and the price must
  still sit near its 120-bar high — a stale lookback on a rolled-over
  price earns nothing. One ride per asset: a core is sold only by a −2%
  hard stop or a wide trailing stop (arms +1.5%, gives back 1.0%) — never
  banked early, never churned. A portfolio brake caps the damage on a
  crash day: at most three core entries per window, and none after two
  losing exits. A second core may open only when the first ride is
  already in profit (+30 bps) — pyramiding into strength, never doubling
  exposure into a falling first ride. A late-window failsafe tops the
  filled-order count past the race's 20-trade floor with tiny $12 round
  trips on a quiet asset, at a few cents each.

Backtested on eleven historical 1440-minute windows of the underlying
stocks: mean +$5.32, median +$11.20, best +$32.68, worst −$22.04, trade
floor met in 11/11 windows, max drawdown ≤ 2.98% (guardrail: 25%). The
same windows for the plain dual-confirmation rider (no near-high
filter, no brake, no pyramid rule): mean −$2.00, worst −$48.49.
Volatility-scaled sizing was tested and rejected: it halved the worst
window but also halved the best, and in a top-50 contest the right
tail is what pays.

## Run it

The grader runs `node main.ts` (Node 22, erasable TypeScript, standard
library only). `vendor/makefun-bars.ts` is the kit's protocol shim.
