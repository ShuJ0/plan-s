# Behavior contract and golden corpus

The frozen behavior surface used by the refactor lines. Product code is unchanged by this batch; these files describe
what the current code answers so a later refactor can be compared against it byte for byte.

## Files

| Path | Holds |
| --- | --- |
| `electron/bridge-contract.json` | The 158 `window.ogb` paths and 15 remote-safe keys kept for the last two releases. |
| `server/routes/http-contract.json` | The assembled application route table: 461 rows (449 entries, 12 legacy handlers), 462 method-path entries, and the top 50 client-called endpoints selected from the enumerable entries. |
| `shared/wire-contract.json` | The frozen export surface of `shared/wire.ts`: file hash, 109 exports with declaration hashes. |
| `contracts/golden/bridge.json` | One deterministic invocation of every one of the 158 bridge paths against a fake Electron IPC channel. |
| `contracts/golden/http.json` | Status, content type and normalized response body for the top 50 HTTP endpoints in rank order. |
| `contracts/golden/wire.json` | Runtime behavior cases for the exported values and helpers of `shared/wire.ts`. |
| `contracts/golden/coverage.json` | Coverage counts: 158/158 bridge and 50/50 HTTP, 208/208 = 100% of the required contract entries. |
| `contracts/http-fixture/` | The seeded data folder (`bot-1`, `thread-1`, fixed environment id) used for HTTP recording. |
| `contracts/http-cases.json` | The 50 canonical requests, in the same rank order as the manifest. |
| `contracts/whitelist.json` | Accepted old/new byte differences; empty because the baseline and the new tree are byte-identical. |

## Commands

From `workbench/`:

```sh
node --experimental-strip-types scripts/contract-golden.ts verify
node --experimental-strip-types scripts/contract-golden.ts record --out contracts/golden
```

Recording another tree (for example a clean baseline checkout) uses the same script and fixture:

```sh
node --experimental-strip-types scripts/contract-golden.ts record \
  --root /path/to/baseline/workbench \
  --out /path/to/baseline-recording
node --experimental-strip-types scripts/contract-golden.ts diff \
  --old /path/to/baseline-recording --new contracts/golden
```

`verify` boots the real server once with `contracts/http-fixture`, reads the assembled `ROUTES` table through the
recording hook in `scripts/testing/route-inventory-hook.mjs`, compares every regenerated golden and snapshot byte for
byte, and fails below 90% contract coverage.

## How the corpus is selected

- **Bridge:** all 158 paths in `electron/bridge-contract.json`, in file order. Each function path gets a fixed canonical
  input; listener paths register a probe callback, receive one synthetic event, and unsubscribe. `platform` is
  normalized to `<platform>`, and the preload gets fixed argv (`--omb-app-version=0.1.196`, company desktop on).
- **HTTP inventory:** the real `ROUTES` table built by `server/index.ts` is dumped from the booted process. Entry rows
  keep their literal or regular-expression path; legacy handler rows keep a hash of their handler source.
- **HTTP top 50:** distinct `method + path` pairs called by non-test `api(...)` call sites under `src/`, matched against
  the 462 enumerable `RouteEntry` method-path rows, ranked by call-site count descending, then path and method ascending.
  Samples and the matched route row are recorded in `server/routes/http-contract.json`; the 12 legacy handler rows are
  listed with a source hash rather than expanded into paths.
- **HTTP normalization:** the data folder path, pid, port numbers, ISO timestamps, platform name and the local-computer
  commands object are replaced with placeholders before hashing. Everything else is compared as raw response text.
- **Wire:** `shared/wire.ts` file hash plus every exported declaration hash; runtime cases cover all exported constant
  values, patterns, predicates and list helpers.

## Differences

`contracts/whitelist.json` must stay empty unless a byte difference is signed off separately in review. Recording the
same corpus on `main@dbae2e1d` and on this branch produced zero differences; evidence is under
`ai-docs/evidence/178/` at the repository root.
