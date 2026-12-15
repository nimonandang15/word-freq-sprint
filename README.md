# Fastest Top-10 Word Frequency Sprint in Node

[![make.fun](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)
[![rank](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/nimonandang15/word-freq-sprint/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)
[![reward](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/nimonandang15/word-freq-sprint/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)

Top 10 most frequent lowercase ASCII words in Node.js 22, standard library
only. `main.ts` reads the sole `.in` file in `$MAKEFUN_INPUT_DIR`
(default `/input`) and writes `<word> <count>` lines, count descending then
word ascending, to the matching `.out` file in `$MAKEFUN_OUTPUT_DIR`
(default `/output`).

## Algorithm

No string is allocated per word. The input buffer is scanned once; a byte
is a letter exactly when it is `>= 97` (whitespace is below, letters are
97-122), and reading past the end yields `undefined`, which fails that
test, so the scan needs no per-byte bounds check.

- **1-3 letters:** counted in a direct array indexed by the word's base-32
  code (5 bits per letter; codes of different lengths are disjoint).
- **4-12 letters:** encoded exactly as two base-32 codes (first 6 letters,
  remaining up to 6) and counted in an open-addressing hash table keyed by
  that pair, so different words can never be merged by a hash collision.
- **13+ letters:** counted in a second open-addressing table keyed by a
  hash of every letter; a hit is counted only after a full byte-for-byte
  comparison (`Buffer.compare`) with the stored occurrence, so long words
  sharing a long prefix, and words crafted to collide under common 32-bit
  hashes, stay distinct.

Both tables keep an occupied-slot list, so selection scans distinct words
rather than table capacity. Selection finds the tenth-highest count, takes
every word above it, and fills the remaining places with the
lexicographically smallest words tied at that count, comparing encoded
words and byte ranges directly against the current tenth word. Only the
answer words (and tied candidates that beat the tenth) are ever turned
into strings.

## Verification

All four public examples pass, including the 1.37 MB practice case.
Randomized corpora (ties at 10th place, prefix words, `constructor`,
length boundaries 1/3/4/6/7/12/13, 3,000-letter families sharing a
2,999-letter prefix, counts past 131,074, up to 88,000 distinct words,
mixed whitespace, word at EOF with no trailing whitespace, empty input,
and a 75 MB synthetic) match a naive `split` + `Map` reference exactly.
On the practice case the spawned program runs in about 155 ms against
about 239 ms for that naive reference on the same machine (Node start-up
included in both); on the 75 MB synthetic, about 1.0 s against 5.1 s.
