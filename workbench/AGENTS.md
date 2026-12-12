# Workbench agent notes

Before claiming a server or conversation change works, follow the isolated-fixture guidance in [`README.md`](README.md). Never verify a mutation against the live app or the person's data.

UI changes follow [`DESIGN.md`](DESIGN.md). Its numeric rules (colour, type size, weight, radius) are a lint with a ratchet: `node ../ai-docs/cli.ts check`.

## Comments

A comment is for what the code cannot say: a license, an outside fact with its version, the doc comment of a public contract, an upstream issue link, a security invariant. The rest is linted by `ai-docs/checks/comments.ts`: do not narrate the next line, record history, draw banners, leave commented-out code, point at other files, or suppress a lint rule that guards correctness. When the code needs a paragraph, change the code. A rule belongs in a type, a test or a lint rule.
