// Minimal stdio MCP server used by verify-engine-checkpoints.ts: one tool writes the
// checkpoint result file at a path fixed by the verifier, so every engine's tool-call
// checkpoint lands the same observable artifact outside the model's own workspace.
import { createInterface } from "node:readline";
import { writeFileSync } from "node:fs";

const targetFile = process.argv[2];
if (!targetFile) {
  process.stderr.write("checkpoint-mcp-server.mjs needs a target file path\n");
  process.exit(2);
}

const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  let frame;
  try { frame = JSON.parse(line); } catch { return; }
  if (frame.id === undefined) return;
  const reply = (result) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: frame.id, result })}\n`);
  if (frame.method === "initialize") {
    reply({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "checkpoint_mcp", version: "1" } });
  } else if (frame.method === "tools/list") {
    reply({ tools: [{
      name: "write_checkpoint_result",
      description: "Write the checkpoint result file with the supplied content, then return.",
      inputSchema: {
        type: "object",
        properties: { content: { type: "string", description: "Exact text to write to the result file" } },
        required: ["content"],
      },
    }] });
  } else if (frame.method === "tools/call") {
    if (frame.params?.name !== "write_checkpoint_result") {
      reply({ content: [{ type: "text", text: `unknown tool ${String(frame.params?.name ?? "")}` }], isError: true });
      return;
    }
    const content = frame.params?.arguments?.content;
    if (typeof content !== "string") {
      reply({ content: [{ type: "text", text: "content must be a string" }], isError: true });
      return;
    }
    try {
      writeFileSync(targetFile, content);
      reply({ content: [{ type: "text", text: "wrote checkpoint result" }] });
    } catch (error) {
      reply({ content: [{ type: "text", text: `write failed: ${error instanceof Error ? error.message : String(error)}` }], isError: true });
    }
  } else {
    reply({});
  }
});
rl.on("close", () => process.exit(0));
