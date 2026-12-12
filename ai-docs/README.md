# ai-docs

The executable form of this repository's AI-facing prose.

- `inventory.json` — every doc written for an agent, its tier, how it loads, and its
  estimated tokens (`lib/tokens.ts`).
- `registry.ts` — one record per directive: quote, what enforced it before, what
  enforces it now, verdict, probe.
- `policy/` — the data the prose used to carry: triage labels, ADR-0002's
  allowlist, DESIGN.md's numbers.
- `checks/` — the lints and tests, one file per document.
- `probes.ts` — a clean fixture, one mutation per rule, and the rule that must fire.
- `baseline.json` — today's counts; a check may only get quieter.
- `report/index.html` — the evidence page (`evidence/report.png`).
- `evidence/session.cast` — the recorded run; `render-cast.py` turns it into
  `evidence/session.mp4` (15s, re-timed so the output is readable).

```sh
node --experimental-strip-types ai-docs/cli.ts check       # 10 checks, ratchet
node --experimental-strip-types ai-docs/cli.ts probe       # 18 mutations
node --experimental-strip-types ai-docs/cli.ts inventory   # token ledger
node --experimental-strip-types --test ai-docs/tests/*.test.ts
node --experimental-strip-types ai-docs/record.ts          # asciinema cast
```

Both AGENTS.md files point here; nothing in a doc is trusted unless a check
covers it or the registry says `keep-prose` with a reason.