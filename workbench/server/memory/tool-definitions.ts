// Tool names and model-facing schemas for the Hindsight memory tools (shared with the tool catalog).
export const MEMORY_TOOL_NAMES = ["memory_remember", "memory_recall", "memory_reflect", "memory_forget", "session_search"] as const;

export const MEMORY_TOOL_DEFINITIONS = [
  {
    name: "memory_remember",
    description:
      "Save one durable fact, preference or log line to your Hindsight memory. scope defaults to everywhere; thread keeps it in this conversation's thread notes; user saves to the person's user bank. kind=log records a dated log entry that is not loaded automatically. expires_at is an optional YYYY-MM-DD last day; an invalid date is kept with a warning and never auto-expires. To change your mind, remember the new fact; consolidation updates derived observations.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        content: { type: "string", minLength: 1 },
        scope: { type: "string", enum: ["everywhere", "thread", "user"] },
        kind: { type: "string", enum: ["fact", "preference", "log"] },
        expires_at: { type: "string" },
      },
      required: ["content"],
    },
  },
  {
    name: "memory_recall",
    description:
      "Search your Hindsight memories across the banks this conversation may read. Returns dated, typed facts, observations and user profile notes with their sources. Uses strict tag scope and always prefers consolidated observations.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string", minLength: 1 },
        max_tokens: { type: "integer", minimum: 100 },
      },
      required: ["query"],
    },
  },
  {
    name: "memory_reflect",
    description:
      "Ask your Hindsight memory a synthesized question about what you remember or how we decided something. Uses the same strict tag scope as recall and the bank's reflect mission and disposition.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string", minLength: 1 },
        max_tokens: { type: "integer", minimum: 100 },
      },
      required: ["query"],
    },
  },
  {
    name: "memory_forget",
    description:
      "Forget a described fact or keyword. Finds matching facts and documents in the allowed memory and user banks, deletes or invalidates them, clears or refreshes derived observations and the core memory page, and installs a hard gate so later writes cannot learn the term back.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { about: { type: "string", minLength: 1 } },
      required: ["about"],
    },
  },
  {
    name: "session_search",
    description:
      "Search your own earlier conversations through Hindsight chat documents scoped to the threads you may read. Supply thread_id with message_id to read one message's full text from the Workbench messages store.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string" },
        since: { type: "string" },
        until: { type: "string" },
        thread_id: { type: "string" },
        message_id: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 25 },
      },
      required: [],
    },
  },
] as const;

