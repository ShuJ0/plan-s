import { spawn } from "node:child_process";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { CONTAINER, CUA_EXECUTABLE, CUA_SOCKET } from "./container-computer.ts";
import { omittedFromErrorNote } from "./mcp-error-result.ts";

const temporary: string[] = [];

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

// The fake ssh/docker executables below are POSIX shell scripts. The production
// bridge remains portable; only these byte-for-byte process fixtures are gated.
const posixOnly = describe.skipIf(process.platform === "win32");

const LUME_HOST = "lume@192.168.64.2";
const LUME_SOCKET = "/Users/lume/Library/Caches/cua-driver/cua-driver.sock";
const LUME_SSH_ARGS =
  `-T -o BatchMode=yes -o ConnectTimeout=5 -o ServerAliveInterval=15 -o ServerAliveCountMax=3 ${LUME_HOST} ` +
  `env CUA_DRIVER_RS_UPDATE_CHECK=false CUA_DRIVER_RS_TELEMETRY_ENABLED=false /usr/local/bin/cua-driver ` +
  `mcp --socket ${LUME_SOCKET} --embedded`;

function runBridge(args: string[], env: NodeJS.ProcessEnv, input: string) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [fileURLToPath(new URL("./container-mcp.ts", import.meta.url)), ...args],
      { env: { ...process.env, NODE_NO_WARNINGS: "1", ...env }, stdio: ["pipe", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(input);
  });
}

async function fakeExecutable(name: string, script: string): Promise<string> {
  const bin = await mkdtemp(join(tmpdir(), `openmausbot-fake-${name}-`));
  temporary.push(bin);
  const path = join(bin, name);
  await writeFile(path, script, { mode: 0o700 });
  await chmod(path, 0o700);
  return bin;
}

async function controlServer(held: boolean, blockedReason?: string) {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    requests.push(request.url ?? "");
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ held, helpOpen: false, ...(blockedReason ? { blockedReason } : {}) }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/api/internal/computer-control?botId=bot-1`,
    requests,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

posixOnly("Local VM Cua MCP bridge", () => {
  it("passes MCP bytes unchanged to cua-driver mcp over the container runtime", async () => {
    const bin = await mkdtemp(join(tmpdir(), "openmausbot-container-mcp-"));
    temporary.push(bin);
    const fakeDocker = join(bin, "docker");
    await writeFile(
      fakeDocker,
      "#!/bin/sh\nprintf 'ARGS:%s\\n' \"$*\" >&2\ncat\n",
      { mode: 0o700 },
    );
    await chmod(fakeDocker, 0o700);

    const input = '{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n';
    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [fileURLToPath(new URL("./container-mcp.ts", import.meta.url)), "docker", CONTAINER, CUA_SOCKET],
        {
          env: { ...process.env, OMB_EXTRA_PATH: bin, NODE_NO_WARNINGS: "1" },
          stdio: ["pipe", "pipe", "pipe"],
        },
      );
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
      child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stdout, stderr }));
      child.stdin.end(input);
    });

    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toBe(input);
    expect(result.stderr).toContain(
      `ARGS:exec -i -u cua -e HOME=/home/cua -e DISPLAY=:1 -e CUA_DRIVER_INSTALL_CHANNEL=python_package ` +
        `-e CUA_DRIVER_RS_TELEMETRY_ENABLED=false -e CUA_DRIVER_RS_UPDATE_CHECK=false ${CONTAINER} ` +
        `${CUA_EXECUTABLE} mcp --socket ${CUA_SOCKET}`,
    );
  });

  it("answers ping locally so the bundled cua-driver is not invoked", async () => {
    const bin = await mkdtemp(join(tmpdir(), "openmausbot-container-mcp-ping-"));
    temporary.push(bin);
    const fakeDocker = join(bin, "docker");
    await writeFile(
      fakeDocker,
      `#!/bin/sh\n` +
        `printf 'ARGS:%s\\n' "$*" >&2\n` +
        `while IFS= read -r line; do\n` +
        `  case "$line" in\n` +
        `    *'"method":"ping"'* ) printf 'PING-RECEIVED:%s\\n' "$line" >&2 ;;\n` +
        `    *'"method":"tools/list"'* ) printf '{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}\\n' ;;\n` +
        `  esac\n` +
        `done\n`,
      { mode: 0o700 },
    );
    await chmod(fakeDocker, 0o700);

    const input =
      '{"jsonrpc":"2.0","id":2,"method":"ping","params":{}}\n' +
      '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}\n';

    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [fileURLToPath(new URL("./container-mcp.ts", import.meta.url)), "docker", CONTAINER, CUA_SOCKET],
        {
          env: { ...process.env, OMB_EXTRA_PATH: bin, NODE_NO_WARNINGS: "1" },
          stdio: ["pipe", "pipe", "pipe"],
        },
      );
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
      child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stdout, stderr }));
      child.stdin.end(input);
    });

    expect(result.code, result.stderr).toBe(0);
    const lines = result.stdout.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
    expect(lines).toEqual([
      { jsonrpc: "2.0", id: 2, result: {} },
      { jsonrpc: "2.0", id: 1, result: { tools: [] } },
    ]);
    expect(result.stderr).not.toContain("PING-RECEIVED");
    expect(result.stderr).toContain(
      `ARGS:exec -i -u cua -e HOME=/home/cua -e DISPLAY=:1 -e CUA_DRIVER_INSTALL_CHANNEL=python_package ` +
        `-e CUA_DRIVER_RS_TELEMETRY_ENABLED=false -e CUA_DRIVER_RS_UPDATE_CHECK=false ${CONTAINER} ` +
        `${CUA_EXECUTABLE} mcp --socket ${CUA_SOCKET}`,
    );
  });
  it("explains unconfirmed accessibility input without changing other tool results", async () => {
    const bin = await mkdtemp(join(tmpdir(), "openmausbot-container-mcp-input-"));
    temporary.push(bin);
    const receipts = [
      ["Typed 14 character(s) (via targeted AT-SPI).", "unverifiable", "accessibility"],
      ["Set value of element [42] to 'VM funcionando' (path=ax); but the element reads back ''.", "suspected_noop", "accessibility"],
      ["Clicked element [43] (pid 245).", "unverifiable", "accessibility"],
      ["Typed 14 character(s) as real key events (delivery_mode=foreground, focus_after=target); not verified — confirm with a screenshot.", "unverifiable", "global_input"],
    ].map(([text, effect, route], id) => ({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }], structuredContent: { effect, route } } }));
    const script = ["#!/bin/sh", ...receipts.map((receipt) => `IFS= read -r line && printf '%s\\n' '${JSON.stringify(receipt).replaceAll("'", "'\\''")}'`), ""].join("\n");
    await writeFile(join(bin, "docker"), script, { mode: 0o700 });
    const child = spawn(
      process.execPath,
      [fileURLToPath(new URL("./container-mcp.ts", import.meta.url)), "docker", CONTAINER, CUA_SOCKET],
      { env: { ...process.env, OMB_EXTRA_PATH: bin, NODE_NO_WARNINGS: "1" }, stdio: ["pipe", "pipe", "pipe"] },
    );
    const calls = ["type_text", "set_value", "click", "type_text"].map((name, id) => JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: {} } }));
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    const closed = new Promise((resolve, reject) => { child.on("error", reject); child.on("close", resolve); });
    child.stdin.end(calls.join("\n") + "\n");
    expect(await closed, stderr).toBe(0);
    const results = stdout.trim().split("\n").map((line) => JSON.parse(line));
    expect(results).toHaveLength(4);
    for (const [index, receipt] of receipts.slice(0, 2).entries()) {
      expect(results[index]).toEqual({
        ...receipt,
        result: { ...receipt.result, content: [{ type: "text", text: expect.stringMatching(/could not confirm.*type_text.*foreground.*clipboard_write/s) }] },
      });
      expect(results[index].result.content[0].text.startsWith(receipt.result.content[0]!.text), "keeps the driver's own line").toBe(true);
    }
    expect(results.slice(2)).toEqual(receipts.slice(2));
  });

  it("never hands an engine an error result that carries a screenshot", async () => {
    const bin = await mkdtemp(join(tmpdir(), "openmausbot-container-mcp-error-"));
    temporary.push(bin);
    const fakeDocker = join(bin, "docker");
    // cua-driver 0.37.0 answers a refused action with its error text plus a screenshot; success keeps its screenshot.
    await writeFile(
      fakeDocker,
      `#!/bin/sh\n` +
        `while IFS= read -r line; do\n` +
        `  case "$line" in\n` +
        `    *'"id":1'* ) printf '%s\\n' '{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"refused"},{"type":"image","data":"iVBORw0KGgo=","mimeType":"image/png"}],"isError":true}}' ;;\n` +
        `    *'"id":2'* ) printf '%s\\n' '{"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"image","data":"iVBORw0KGgo=","mimeType":"image/png"}]}}' ;;\n` +
        `  esac\n` +
        `done\n`,
      { mode: 0o700 },
    );
    await chmod(fakeDocker, 0o700);

    const input =
      '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"click","arguments":{}}}\n' +
      '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_desktop_state","arguments":{}}}\n';
    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [fileURLToPath(new URL("./container-mcp.ts", import.meta.url)), "docker", CONTAINER, CUA_SOCKET],
        {
          env: { ...process.env, OMB_EXTRA_PATH: bin, NODE_NO_WARNINGS: "1" },
          stdio: ["pipe", "pipe", "pipe"],
        },
      );
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
      child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stdout, stderr }));
      child.stdin.end(input);
    });

    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout.trim().split("\n").map((line) => JSON.parse(line))).toEqual([
      {
        jsonrpc: "2.0",
        id: 1,
        result: { content: [{ type: "text", text: "refused" }, { type: "text", text: omittedFromErrorNote(1) }], isError: true },
      },
      { jsonrpc: "2.0", id: 2, result: { content: [{ type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" }] } },
    ]);
  });

  it("starts cua-driver in the Lume VM over ssh, with the guest env and --embedded", async () => {
    const bin = await fakeExecutable("ssh", "#!/bin/sh\nprintf 'ARGS:%s\\n' \"$*\" >&2\ncat\n");
    const input = '{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n';

    const result = await runBridge(["ssh", LUME_HOST, LUME_SOCKET], { OMB_EXTRA_PATH: bin }, input);

    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toBe(input);
    expect(result.stderr).toContain(`ARGS:${LUME_SSH_ARGS}`);
  });

  it("rejects an ssh host or socket that could smuggle another command", async () => {
    const bin = await fakeExecutable("ssh", "#!/bin/sh\nprintf 'RAN\\n' >&2\ncat\n");
    const bad = [
      ["ssh", "lume@192.168.64.2 -o ProxyCommand=sh", LUME_SOCKET],
      ["ssh", "lume@192.168.64.2", "relative/cua-driver.sock"],
      ["ssh", "lume@192.168.64.2", "/Users/lume/Library/Caches/cua-driver/cua driver.sock"],
      ["ssh", "lume@192.168.64.2", "/Users/lume/Library/Caches/cua-driver/cua\"driver.sock"],
      ["ssh", "lume@192.168.64.2", "/Users/lume/Library/Caches/cua-driver/cua-driver.sock\n"],
    ];
    for (const args of bad) {
      const result = await runBridge(args, { OMB_EXTRA_PATH: bin }, "");
      expect(result.code, args.join(" ")).toBe(2);
      expect(result.stderr, args.join(" ")).toContain("invalid Local VM connection");
      expect(result.stderr, args.join(" ")).not.toContain("RAN");
    }
  });

  it("refuses a tools/call at the bridge while the control service holds the Lume desktop, before ssh sees it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "openmausbot-ssh-held-"));
    temporary.push(dir);
    const log = join(dir, "seen.log");
    const bin = await fakeExecutable(
      "ssh",
      `#!/bin/sh\nprintf 'ARGS:%s\\n' "$*" >> "${log}"\nwhile IFS= read -r line; do printf '%s\\n' "$line" >> "${log}"; done\n`,
    );
    const control = await controlServer(true, "The person is using the Lume VM.");
    try {
      const input = '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_desktop_state","arguments":{}}}\n';
      const result = await runBridge(
        ["ssh", LUME_HOST, LUME_SOCKET],
        { OMB_EXTRA_PATH: bin, OMB_CONTROL_URL: control.url, OMB_CONTROL_TOKEN: "token" },
        input,
      );

      expect(result.code, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout.trim()).result).toEqual({
        content: [{ type: "text", text: "The person is using the Lume VM." }],
        isError: true,
      });
      expect(await readFile(log, "utf8")).not.toContain('"method":"tools/call"');
      expect(control.requests).toHaveLength(1);
    } finally {
      await control.close();
    }
  });

  it("forwards a tools/call to ssh once the control service frees the Lume desktop", async () => {
    const dir = await mkdtemp(join(tmpdir(), "openmausbot-ssh-free-"));
    temporary.push(dir);
    const log = join(dir, "seen.log");
    const bin = await fakeExecutable(
      "ssh",
      "#!/bin/sh\n" +
        `printf 'ARGS:%s\\n' "$*" >> "${log}"\n` +
        "while IFS= read -r line; do\n" +
        `  printf '%s\\n' "$line" >> "${log}"\n` +
        "  case \"$line\" in\n" +
        "    *'\"method\":\"tools/call\"'*) printf '%s\\n' '{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"content\":[{\"type\":\"text\",\"text\":\"done in the VM\"}]}}' ;;\n" +
        "  esac\n" +
        "done\n",
    );
    const control = await controlServer(false);
    try {
      const input = '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_desktop_state","arguments":{}}}\n';
      const result = await runBridge(
        ["ssh", LUME_HOST, LUME_SOCKET],
        { OMB_EXTRA_PATH: bin, OMB_CONTROL_URL: control.url, OMB_CONTROL_TOKEN: "token", OMB_COMPUTER_JOURNAL: "desk" },
        input,
      );

      expect(result.code, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout.trim())).toEqual({
        jsonrpc: "2.0",
        id: 1,
        result: { content: [{ type: "text", text: "done in the VM" }] },
      });
      expect(await readFile(log, "utf8")).toContain('"method":"tools/call"');
      expect(control.requests.filter((url) => url.startsWith("/api/internal/computer-control"))).toHaveLength(1);
      // The Lume bridge journals with the container bridge's place, so saved steps and the Skill Burger still line up.
      expect(control.requests.some((url) => url.startsWith("/api/internal/computer/journal") && url.includes("for=desk") && url.includes("place=vm"))).toBe(true);
    } finally {
      await control.close();
    }
  });
});
