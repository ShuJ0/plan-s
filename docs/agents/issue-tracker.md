# Issue tracker：GitHub

Issues 与 specs 存放在 GitHub issues。所有操作走 `gh` CLI，repo 由 `git remote -v` 推断。

## 守卫（由代码执行）

- 只向本 repo 提交 issue：`ai-docs/checks/issue-target.ts` 比对 origin remote 与 `ai-docs/policy/triage.ts`。
- 不要提交到上游 skills repo（`mattpocock/skills`），除非用户拥有它；fork 里 `gh` 可能默认指向上游 parent，先 `gh repo view --json nameWithOwner` 确认。
- 标签只用 canonical 集合，同上；`node ai-docs/cli.ts check` 校验。
- PRs as a request surface: **no**（`ISSUE_TRACKER` 常量）。

## 命令

- **Create**: `gh issue create --title "..." --body "..."`（多行 body 用 heredoc）
- **Read**: `gh issue view <n> --json number,title,body,labels,comments`
- **List**: `gh issue list --state open --json number,title,body,labels`，按需 `--label`
- **Comment / label**: `gh issue comment <n> --body "..."`、`gh issue edit <n> --add-label "..."`
- **Close**: 先 `gh issue comment`，再 `gh issue close`。对已关闭的 issue，`gh issue close --comment` 会丢掉 comment 且退出码仍是 0。
- **Blocking**: `gh issue edit <child> --add-blocked-by <n>`（gh 2.94+）；旧版用 `gh api --method POST repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`，其中 db-id 来自 `gh api repos/<owner>/<repo>/issues/<n> --jq .id`。不可用时在 child body 顶部写 `Blocked by: #<n>`。open blockers 计数：`gh api repos/<owner>/<repo>/issues/<n> --jq .issue_dependencies_summary.blocked_by`。
- **Sub-issue**: `gh issue edit <parent> --add-sub-issue <child>`；否则在 child body 顶部写 `Part of #<parent>`。
- **Number space**: `#42` 可能是 issue 或 PR。先 `gh pr view 42`，失败再 `gh issue view 42`。

## Wayfinding

map 是单个带 `wayfinder:map` label 的 issue，tickets 是它的 sub-issues（labels：`wayfinder:<type>`）。Claim：`gh issue edit <n> --add-assignee @me`。Frontier：列出 map 的 open children，丢弃有 open blocker 或已有 assignee 的，按 map 顺序取第一个。
