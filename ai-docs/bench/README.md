# Ablation bench

A 13-violation fixture, the same for three arms. Ground truth: `ground-truth.json`.
Answers are written to `answers/<arm>.json`; `grade.ts` scores them.

- `prose`: the text the repo carried at 2d3840a (comment policy, DESIGN rules, label table).
- `code`: the output of `ai-docs/cli.ts check --root ai-docs/bench/fixture --only ...`.
- `both`: prose plus that output.
