/** The copy rules for Simple (normal) mode from plan-s v3 vocabulary source:
 *  docs/plan-s-v3-词表-唯一来源-2026-12-13.md. Code-level names (agent, Chief, routine, canvas) stay untouched. */

export const FORBIDDEN_NORMAL_MODE_COPY = [
  "Harness", "CLI", "Node", "npm", "provider", "token", "API key", "Base URL", "MCP",
  "cron", "webhook", "workflow", "agent", "routine", "Skill Burger", "canvas", "VM",
  "Chief", "teammate", "Plan & billing", "Phone",
] as const;

export const RETIRED_CHINESE_COPY = [
  "例行任务", "高级模式", "其他服务", "保险库", "能力编排", "工作流", "API 密钥",
  "DeepSeek Harness", "云端桌面", "云桌面", "多步技能", "Skill Burger", "机器人", "手机", "访问令牌",
] as const;

// Product and engine names are explicitly allowed by the vocabulary source. Their presence must not trip the scan
// even when one contains a forbidden substring (AgentMail, agent-browser and so on).
const PRODUCT_NAMES = /\b(?:Claude|DeepSeek|OpenAI|Gemini|Grok|Cursor|Kimi|Qwen|Copilot|Codex|ChatGPT|Anthropic|ElevenLabs|Fish Audio|OpenRouter|ModelGo|Mistral|Cerebras|Groq|MiniMax|Notion|Gmail|Slack|Discord|GitHub|Google|Linear|Composio|1Password|Bitwarden|Vapi|Telnyx|AgentPhone|AgentMail|Agentcard|Whop|Higgsfield|BubblaV|Cloudflare|Vercel|Netlify|Lume|Docker|Podman|Stripe|Ollama|EXO|LM Studio|Unsloth|oMLX|Antigravity|Hermes|OpenClaw|OpenCode|OpenAI-compatible|agent-browser|Claude Code)\b/gi;

const RULES: ReadonlyArray<readonly [string, RegExp]> = FORBIDDEN_NORMAL_MODE_COPY.map((word) => {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return [word, new RegExp(`\\b${escaped}s?\\b`, "i")] as const;
});

/** Words the normal-mode visible copy may not contain. Placeholders ({tokens} and so on) and product names are
 * ignored so the allow list is never falsely hit. */
export function normalModeCopyViolations(text: string): string[] {
  const cleaned = text.replace(/\{\w+\}/g, " ").replace(PRODUCT_NAMES, " ");
  return RULES.filter(([, pattern]) => pattern.test(cleaned)).map(([word]) => word);
}

/** The Chinese half of the same vocabulary, for the six groups and the Settings jargon table. */
export function retiredChineseCopyViolations(text: string): string[] {
  return RETIRED_CHINESE_COPY.filter((phrase) => phrase === "其他服务"
    ? /其他服务(?!器)/.test(text)
    : text.includes(phrase));
}
