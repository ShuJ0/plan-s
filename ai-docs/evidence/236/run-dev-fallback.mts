// H8 #236 dev fallback check: the same helper lifecycle can run against a developer's existing
// Hindsight 1.3.2 venv (H4) via HINDSIGHT_API_BIN + HINDSIGHT_HF_HOME instead of the bundle.
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHindsightHelper } from "../../../workbench/server/hindsight/helper.ts";
import { resolveGatewayUpstream } from "../../../workbench/server/hindsight/llm-gateway.ts";

const outPath = process.argv[2] ?? join(import.meta.dirname, "raw", "dev-fallback.json");
const dataDir = mkdtempSync(join(tmpdir(), "h8-dev-fallback-"));
const result: Record<string, unknown> = { ranAt: new Date().toISOString(), mock: false, mode: "dev-fallback" };
const helper = createHindsightHelper({
  dataDir,
  env: {
    ...process.env,
    HINDSIGHT_API_BIN: process.env.HINDSIGHT_API_BIN ?? "",
    HINDSIGHT_HF_HOME: process.env.HINDSIGHT_HF_HOME ?? "",
    OMB_HINDSIGHT_HELPER_DIR: "",
  },
  llmModel: "deepseek-flash",
  gatewayUpstream: () => resolveGatewayUpstream({ env: process.env, dataDir, config: {} }),
  log: () => {},
});
try {
  await helper.prepare();
  const t0 = Date.now();
  await helper.start();
  result.startMs = Date.now() - t0;
  result.status = helper.status();
  const noAuth = await fetch(`${helper.baseUrl}/health`);
  result.unauthorizedStatus = noAuth.status;
  const withAuth = await fetch(`${helper.baseUrl}/health`, { headers: { authorization: `Bearer ${helper.token}` } });
  result.healthStatus = withAuth.status;
  result.health = await withAuth.json();
  const version = await fetch(`${helper.baseUrl}/version`, { headers: { authorization: `Bearer ${helper.token}` } });
  result.version = await version.json();
  result.passed = result.status.helperKind === "dev" && result.status.state === "ready" && result.unauthorizedStatus === 401 && result.healthStatus === 200 && (result.version as { api_version?: string }).api_version === "1.3.2";
} catch (error) {
  result.error = error instanceof Error ? error.message : String(error);
  result.passed = false;
} finally {
  const t1 = Date.now();
  await helper.stop();
  result.stopMs = Date.now() - t1;
  await helper.close();
  rmSync(dataDir, { recursive: true, force: true });
}
mkdirSync(join(outPath, ".."), { recursive: true });
writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`);
console.log(result.passed ? `PASS dev-fallback startMs=${result.startMs} stopMs=${result.stopMs}` : `FAIL dev-fallback ${JSON.stringify(result)}`);
process.exit(result.passed ? 0 : 1);
