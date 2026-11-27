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

## How it works

- **Decode:** the input PNG is parsed chunk by chunk, its IDAT stream is
  inflated, and the rows are unfiltered back to RGBA. Every pixel is preserved
  exactly, including the colour of fully transparent pixels.
- **Colour-type reduction:** the image is scanned once. Greyscale images with
  opaque alpha become colour type 0; images with at most 256 distinct RGBA
  colours become a palette (type 3, with tRNS when alpha varies); greyscale
  images with varying alpha become type 4; opaque colour images become RGB
  (type 2); the rest stay RGBA (type 6). Palette entries are sorted by
  luminance so similar colours get nearby indices and filter well.
- **Filtering:** for every image the program builds several filtered streams
  — per-row minimum signed-sum, per-row minimum estimated entropy, and fixed
  Paeth, Sub, Up, Average and None passes — and compresses each at zlib
  level 9 under the default, filtered and Huffman-only strategies, keeping
  the smallest result. The fixed passes matter most on flat and transparent
  captures, where per-row choices break the long repeated runs the deflater
  matches across rows.
- **Output:** only the chunks the checker reads (IHDR, PLTE, tRNS, IDAT,
  IEND), each with a correct CRC-32, bit depth 8, no interlacing.

## Local grading

On the kit's practice set the entry scores **699,096** (house baseline
fixed-paeth 1.0.0: 420,399), all 8 instances answered, byte-identical
outputs across two runs:

```
node cli/makefun.mjs grade-local --kit . --bot <this repo> --driver process
```

The program reads `/input/<id>/image.png` and writes
`/output/<id>/image.png` (or `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR`
when set), creating each output directory itself.
