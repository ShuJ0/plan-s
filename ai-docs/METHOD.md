# Method

What was measured, and what the numbers do and do not mean.

## 1. Inventory

`inventory.ts` walks every AI-facing document (AGENTS.md, skills, ADRs, architecture and
research docs, judge prompts), records bytes, lines, estimated tokens, headings, the
number of sentences that read as an instruction, how the document reaches a model
(`system-prompt`, `skill-runtime`, `read-on-demand`), and how many of the last 200 commits
touched it.

Tokens are estimated, not tokenized: `lib/tokens.ts` charges one token per CJK character,
one per 4 characters of an ASCII word, and one per punctuation run. Every document is
scored by the same estimator, so the comparison between documents and between the
before/after trees holds even though the absolute number is within roughly 10%.

## 2. Directives

`registry.ts` records 42 rules with the verbatim fragment that carries each one. A rule is
`codify` when a type, lint, test or script enforces it and a probe proves the enforcement
fires; `keep-prose` when it is a judgement no machine can make; `trim` when the text
duplicates something already enforced or is vendor help; `delete` when it points at
something that does not exist. `checks/registry.ts` fails when a quote leaves its
document, so the registry cannot rot silently.

## 3. Probes

For every check there is a clean fixture (`fixtures/clean`) and at least one mutation.
The probe runs the check twice: before the mutation it must find nothing, after it must
find the expected rule. A check that only ever passes is prose with extra steps. Checks
that depend on the whole tree (the upstream allowlist, the issue guard) are probed
through their pure evaluator with synthetic scans instead of files.

## 4. Ablation

A 12-file fixture carries 16 planted defects (`bench/ground-truth.json`). The same audit
task is given to three fresh subagents, each with a different context:

- `prose only`: the rule text the repository carried at commit `2d3840a`
  (comment policy, DESIGN.md rule bullets, label table, domain doc).
- `checker output`: the 16 findings the checks emit for that fixture, nothing else.
- `prose + checker`: both.

They saw the fixture as line-numbered text, used no tools, and answered with
`{file, line, issue}`. Scoring is exact on file and ±1 on line, one report can match one
defect. `fileRecall` ignores granularity: it counts files named at all.

Limits, stated plainly: one run per arm, one model, a small fixture. The result measures
what the context contains, not the general ability of an agent. The code arm can only
find what the checks encode; the prose arm can only find what the prose actually says
(nothing in the old text states that ADR numbers must be unique, which is why it cannot
be found from prose alone).

## 5. Threats to validity

- The prose arm's rule text was abridged to the rule bullets; the full documents are
  larger and might have mentioned more.
- The estimator is deterministic but not a real tokenizer.
- A second prose-only run (fixture inlined in the prompt, no tools) also scored 12/16 with
  zero non-defects. Its prompt included the fixture text, so its token count is not
  comparable with the three arms above; it is a robustness check on the prose ceiling,
  not a fourth arm.
- Ratchet baselines (357 comment findings, 411 design findings) record today's drift;
  they make the checks adoptable without a mass rewrite, and they can only go down.