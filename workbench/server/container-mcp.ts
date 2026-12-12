// A stdio bridge into Cua Driver's MCP server in the Local VM: a container runtime, or the person's Lume macOS VM over ssh.
import { cuaExecArgs } from "./container-computer.ts";
import { runMcpBridge } from "./mcp-bridge.ts";
import { bridgeJournal } from "./saved-steps/journal-tap.ts";

// ssh joins its arguments into one remote shell command, so these are validated as shell words, not just argv.
const SSH_TARGET = /^[A-Za-z_][A-Za-z0-9_-]{0,31}@(?:[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?|\[[0-9a-fA-F:]+\])$/;
const SSH_SOCKET = /^\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;
const LUME_CUA_DRIVER = "/usr/local/bin/cua-driver";
const SSH_ARGS = [
  "-T",
  "-o", "BatchMode=yes",
  "-o", "ConnectTimeout=5",
  "-o", "ServerAliveInterval=15",
  "-o", "ServerAliveCountMax=3",
];

const [transport, containerOrHost, socket] = process.argv.slice(2);
if (!transport || (transport !== "ssh" && !["docker", "podman", "container"].includes(transport))) {
  process.stderr.write("invalid Local VM runtime\n");
  process.exit(2);
}
if (!containerOrHost || !socket) {
  process.stderr.write("invalid Local VM connection\n");
  process.exit(2);
}
const connectionValid = transport === "ssh"
  ? SSH_TARGET.test(containerOrHost) && SSH_SOCKET.test(socket)
  : /^[a-zA-Z0-9_.-]+$/.test(containerOrHost) && socket.startsWith("/run/user/1000/");
if (!connectionValid) {
  process.stderr.write("invalid Local VM connection\n");
  process.exit(2);
}

// The who-is-driving pair rides in env, not argv, which `ps` shows to everyone; the token guards a loopback endpoint.
const controlUrl = process.env.OMB_CONTROL_URL ?? "";
const controlToken = process.env.OMB_CONTROL_TOKEN ?? "";
const journal = bridgeJournal(process.env.OMB_COMPUTER_JOURNAL, { url: controlUrl, token: controlToken }, "vm");

// Cua Driver 0.37.0 can report an AT-SPI write as attempted when Firefox ESR leaves the field empty.
function textInputResultLine(line: string): string {
  if (!line.includes("unverifiable") && !line.includes("suspected_noop")) return line;
  let frame: { result?: { structuredContent?: { effect?: string; route?: string }; content?: Array<{ type?: string; text?: string }> } } | null;
  try {
    frame = JSON.parse(line);
  } catch {
    return line;
  }
  const result = frame?.result;
  const outcome = result?.structuredContent;
  if (outcome?.route !== "accessibility" || (outcome.effect !== "unverifiable" && outcome.effect !== "suspected_noop")) return line;
  const content = result?.content;
  if (!Array.isArray(content)) return line;
  const [first, ...rest] = content;
  if (first?.type !== "text" || typeof first.text !== "string" || !/^(?:Typed \d+ character\(s\) \(via targeted AT-SPI\)\.$|Set value of element \[)/u.test(first.text)) return line;
  const text = `${first.text} The accessibility action could not confirm that the field changed. In Firefox ESR on the Local VM this route can leave a field empty. Check the field with get_window_state before trying again. If it is unchanged, use type_text with the field's window-relative x,y and delivery_mode: foreground, or focus the field and use clipboard_write followed by Ctrl+V. Check the resulting value.`;
  return JSON.stringify({ ...frame, result: { ...result, content: [{ ...first, text }, ...rest] } });
}

runMcpBridge({
  command: transport === "ssh" ? "ssh" : transport,
  args: transport === "ssh"
    ? [
        ...SSH_ARGS,
        containerOrHost,
        // Remote env, not the host's: the guest PATH has no cua-driver, and the update check would dirty stderr.
        "env", "CUA_DRIVER_RS_UPDATE_CHECK=false", "CUA_DRIVER_RS_TELEMETRY_ENABLED=false",
        LUME_CUA_DRIVER, "mcp", "--socket", socket, "--embedded",
      ]
    : cuaExecArgs(["mcp", "--socket", socket], { container: containerOrHost, interactive: true }),
  label: "Cua Driver",
  rewriteResponse: textInputResultLine,
  consoleChild: true,
  // No liveness watchdog: docker fails fast locally, and ssh's ServerAlive options end a half-open link.
  ...(controlUrl && controlToken ? { gate: { url: controlUrl, token: controlToken } } : {}),
  ...(journal ? { journal } : {}),
});
