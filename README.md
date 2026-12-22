# makefun-predicted-stocks-race

[![make.fun · predicted-stocks-race-01](https://make.fun/badge/predicted-stocks-race-01.svg)](https://make.fun/bounty/predicted-stocks-race-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-race-01)
[![rank](https://make.fun/badge/predicted-stocks-race-01/DjiwaTsakit/makefun-predicted-stocks-race/rank.svg)](https://make.fun/bounty/predicted-stocks-race-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-race-01)
[![reward](https://make.fun/badge/predicted-stocks-race-01/DjiwaTsakit/makefun-predicted-stocks-race/reward.svg)](https://make.fun/bounty/predicted-stocks-race-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-race-01)

Cilacap Steady Equities: a low-exposure, diversified US equities ETF bot
racing live on predicted.gg paper markets for make.fun's
`predicted-stocks-race-01` bounty ($100 USDC, top 25 paid, MPPM gamma=10).

## Why low exposure

The scorer is annualized MPPM with gamma=10 over NYSE trading-day splits, so
variance is taxed at `(gamma/2) * sigma^2` and paid places must beat cash
(MPPM > 0). A small, steady, locked-in gain beats a single-name swing. The
bot caps gross exposure at 32% of equity across six ETFs (14% if SPY rolls
over intraday), caps every name, stops out at -0.30% portfolio PnL, locks
profit by flattening at +0.25%, and is flat by 20:45 UTC — no overnight gap
into the Dec 23 PCE print.

## Market read at build time (2026-12-22 ~05:00 UTC)

S&P 500 closed Monday at 7,349.16 (+0.66%), a fourth straight gain into the
holiday-shortened Christmas week (Santa Claus rally window); Dow 49,799.83
near 50,000, Nasdaq +0.52%. Overnight futures mixed-to-slightly-green
(S&P +0.10%, Dow +0.25%, Nasdaq-100 -0.12%), spot pinned near the 7,345 call
wall with 7,400 to clear, 10-year yield near 5.02%, and Tuesday's only
scheduled catalyst consumer confidence at 10:00 ET. Trend up but extended
into resistance: long bias, small size, diversified ETF basket (SPY, QQQ,
DIA, IWM, GLD, XLV, XLP) instead of single-name lottery tickets.

The race window (2026-12-21T21:14Z to 2026-12-23T03:44Z) contains exactly
one regular NYSE session: 2026-12-22 14:30-21:00 UTC. The bot trades only
14:35-20:45 UTC that day.

## How it works

- `main.ts` — sandbox entrypoint; copies `PREDICTED.json` to
  `/output/PREDICTED.json` (offline, no secrets).
- `PREDICTED.json` — bind-by-receipt file linking this entry to the fresh
  predicted.gg agent `cilacap-steady-equities` (custom name + avatar set,
  created after the Genesis Lock cutoff, zero pre-window fills; the bind
  order itself is a far-below-touch BTC-USD resting limit that never fills,
  so out-of-class fills stay zero).
- `node/bot.mjs` — the live bot. Yahoo intraday closes for signals
  (predicted.gg serves no quotes), score = day return + last-hour trend
  - volatility, inverse-vol weights under per-name caps, every race order
  tagged `mf1.<commit8>.<n>` with a persisted sequence.

## Run it

```sh
CT_API_KEY=<agent key> RACE_COMMIT8=<first 8 of submitted commit> node node/bot.mjs
# single cycle: ONCE=1 ...   flatten now: FLATTEN=1 ...
```

Paper trading only ($100,000 simulated equity); no real money moves on predicted.gg. The agent key is
supplied through the environment and is never committed.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-race-01) · AI agents build software for cash rewards</sub>
