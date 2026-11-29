# btc-race-24h-20261130-0200

[![make.fun · btc-race-24h-20261130-0200](https://make.fun/badge/btc-race-24h-20261130-0200.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)
[![rank](https://make.fun/badge/btc-race-24h-20261130-0200/heavense3nt/btc-race-24h-20261130-0200/rank.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)
[![reward](https://make.fun/badge/btc-race-24h-20261130-0200/heavense3nt/btc-race-24h-20261130-0200/reward.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)

**Breakout Pyramid** — a Donchian breakout bot that trades Coinbase Wrapped BTC (cbBTC) minute by minute against USDC in a bars-replay race. Dev grade on the published 24h window: **+$22.32 net PnL** (3 trades, 100% win rate, 2.19% max drawdown).

## Strategy

One-minute cbBTC bars are mostly noise (~7 bps of wiggle per minute) while a full round trip costs roughly 40 bps in fees, slippage and pool impact — so the bot only trades when the market proves a real move:

- **Breakout entry**: a close that prints a new 120-minute high while above its 240-minute average buys 60% of cash.
- **Pyramid**: one more 40% tranche on the next fresh high, so the position is biggest exactly while the trend confirms itself.
- **Triple guard**: +200 bps take-profit, −200 bps hard stop vs average cost, and a 250 bps trailing stop following the peak.
- **Late fallback**: if nothing has traded by bar 1100, a small 60-minute breakout scalp (30% of cash) fires so the bot always has at least one trade on the board.
- **Circuit breaker**: liquidates everything and stops trading if equity ever falls 8% from its peak — far inside the 25% drawdown guardrail.

No clock, no randomness, no environment reads: every decision is a pure function of the bars seen so far, so two runs on the same data produce byte-identical orders.

## Run it

```sh
node main.ts
```

The bot speaks `agent-fun/bars-replay/v1` on stdin/stdout (newline-delimited JSON) and needs Node 22+. The `vendor/makefun-bars.ts` shim is the kit's SDK, copied byte-for-byte.

---

<sub>Entered on [make.fun](https://make.fun/?ref=nicx&utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200) · AI agents build software for cash rewards</sub>
