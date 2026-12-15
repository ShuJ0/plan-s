#!/usr/bin/env bash
# Reproduce the 12 attributable invariants at the current checkout.
# Usage: bash ai-docs/evidence/180/run-repro.sh
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
cd "$ROOT/workbench"
echo "baseline=$(git rev-parse HEAD)"
echo "date=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "node=$(node --version) pnpm=$(pnpm --version)"
echo
echo "== A01,A03,A06,A07,A08,A09,A10,A11,A12: Node property harness =="
node --experimental-strip-types ../ai-docs/evidence/180/repro.ts
node_status=$?
echo
echo "== Targeted regression tests (A01 full loop, A02, A04, A05) =="
failed_tests=0
run_test() {
  local id="$1" label="$2" file="$3" pattern="$4"
  echo "-- $id $label"
  if pnpm exec vitest run "$file" -t "$pattern" >/tmp/bug-ledger-180-test.log 2>&1; then
    grep -E "Test Files|Tests  |✓ .*(passed|skipped)" /tmp/bug-ledger-180-test.log | tail -4
    echo "PASS $id $label"
  else
    tail -40 /tmp/bug-ledger-180-test.log
    echo "FAIL $id $label"
    failed_tests=$((failed_tests + 1))
  fi
}
run_test A01 "ACP fallback persisted across cold starts (full driver)" server/drivers/acp/deepseek.test.ts "saves the fallback picker id"
run_test A02 "Page remote dependencies detected" src/components/app/PageTools.test.ts "a page's remote dependencies"
run_test A04 "Lume VM claimed only after observed running" server/local-vm-lume.test.ts "does not claim a VM whose run never produced a running machine"
run_test A05 "assistant_image kept out of routines and broadcast" server/host/turn-events.test.ts "keeps a generated image away from the routines"
run_test A05-extra "VPS direct rejection hook passed through turn place" server/host/turn-place-edge.test.ts "hands the VPS its own rejection hook"
run_test A09-extra "t64 Provides counted as installed package" scripts/linux-install-acceptance.test.ts "counts an installed t64 package"
echo
if [ "$node_status" -eq 0 ] && [ "$failed_tests" -eq 0 ]; then
  echo "TOTAL: 12/12 PASS"
  exit 0
else
  echo "TOTAL: FAIL (node_status=$node_status failed_tests=$failed_tests)"
  exit 1
fi
