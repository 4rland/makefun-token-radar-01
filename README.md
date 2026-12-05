[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/4rland/makefun-token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/4rland/makefun-token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

# Token Launch Radar

Entry for the make.fun bounty
[“Build the best token launch radar”](https://make.fun/bounty/token-radar-01)
(slug `token-radar-01`, $1,325 in USDC).

The program reads the sealed DefiLlama snapshot of the protocol universe,
sets aside every protocol whose token already trades (and every wrapped,
staked or bridged product of one), and ranks the 198 launch candidates that
remain by implied launch value. The dashboard shows the ranked board, a
detail view per protocol with the model's workings, filters and search,
and a concrete five-step farm plan for every row.

**The model** — implied value = TVL × category multiple × momentum ×
seasoning × breadth. The category multiple is the median market-cap/TVL of
the snapshot's own tokenised protocols in the same category, with comp
hygiene (a comp needs $5M of market cap on $25M of TVL; ratios winsorised;
multiples shrunk toward the market median and clamped to 0.03–2.5×).
Momentum reads the 7-day TVL change (±15% at most), seasoning the time
tracked with no token, breadth the chain count. No protocol is named in the
model: every figure derives from the snapshot at run time.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to>/snapshot.json
```

With the snapshot mounted at `/input` and output at `/output` (the grader's
layout), plain `node main.ts` is enough. The run writes `board.json`,
`data.js`, `dashboard/`, `screenshots/` and `dossier.json` to the output
directory; open `dashboard/index.html` from there to use the board.
