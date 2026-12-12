## Agent skills

### Issue tracker

Issues 与 specs 存放在 GitHub Issues（ShuJ0/plan-s），所有操作走 `gh` CLI。目标 repo 与"不得提交到上游"的守卫由 `ai-docs/checks/issue-target.ts` 校验。See `docs/agents/issue-tracker.md`.

### Triage labels

Canonical labels 的唯一来源是 `ai-docs/policy/triage.ts`，本文不再重复列表；文档、skills 与 workflows 只用这些字符串，由 `ai-docs/checks/labels.ts` 校验。See `docs/agents/triage-labels.md`.

### Domain docs

ADR 在 `docs/adr/`；编号、标题与章节由 `ai-docs/checks/adr.ts` 校验。没有 `GLOSSARY.md`，不要假设它存在。See `docs/agents/domain.md`.

全部规则的自检：`node ai-docs/cli.ts check`。
