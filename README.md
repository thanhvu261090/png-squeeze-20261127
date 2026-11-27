[![make.fun · png-squeeze-01-run-20261127](https://make.fun/badge/png-squeeze-01-run-20261127.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![rank](https://make.fun/badge/png-squeeze-01-run-20261127/thanhvu261090/png-squeeze-20261127/rank.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![reward](https://make.fun/badge/png-squeeze-01-run-20261127/thanhvu261090/png-squeeze-20261127/reward.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)

# Squeeze screenshots into the smallest PNG

A Node 22 program (`main.ts`, built-ins only) that rewrites each 1280×720 RGBA
screenshot as the smallest lossless PNG it can. It decodes the stored input
PNG itself, picks the best colour type per image (palette, grey, grey+alpha,
RGB or RGBA), chooses each row's filter with a minimum signed-sum or
minimum-entropy heuristic (plus fixed-filter passes, which keep long constant
runs such as fully transparent rows aligned for the LZ77 matcher), and keeps
the smallest zlib level-9 stream among several strategies. Deterministic:
two runs write byte-identical outputs, and the whole set of 8 finishes in
about 17 seconds on one CPU, well inside the 60-second budget.
