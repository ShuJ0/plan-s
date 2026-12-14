import { describe, expect, it } from "vitest";

import en from "./en.json";
import zh from "./zh.json";
import {
  FORBIDDEN_NORMAL_MODE_COPY,
  normalModeCopyViolations,
  retiredChineseCopyViolations,
} from "../lib/normal-mode-vocabulary";

const english = en as Record<string, string>;
const chinese = zh as Record<string, string>;

/** The copy families that Simple (normal) mode renders: onboarding, chat, bot panel, Settings pages and the
 * vocabulary source's Settings jargon. Advanced-only surfaces keep code-level names (agent, Chief, routine, canvas). */
const NORMAL_MODE_COPY_PREFIXES = [
  "botPanel.", "botSettings.simple.", "model.", "helperIntro.", "onboarding.", "simpleModePrompt.",
  "noEngines.", "configureAi.", "sidebar.", "chat.", "composer.", "settings.", "usage.", "trace.",
  "computer.simple.", "computer.tab.", "place.", "skills.", "apps.", "connectors.", "keys.", "engines.", "engineSetup.", "routines.", "automations.",
];

// These two labels are rendered only inside the Advanced-only MCP server panel (hidden in Simple mode).
const ADVANCED_ONLY_KEYS = new Set(["apps.filter.mcp", "apps.mcp.add", "connectors.tab.mcp"]);
const inNormalScope = (key: string) => NORMAL_MODE_COPY_PREFIXES.some((prefix) => key.startsWith(prefix)) && !ADVANCED_ONLY_KEYS.has(key);

describe("plan-s v3 vocabulary: Simple mode copy", () => {
  it("has no forbidden word in English normal-mode copy", () => {
    const offending = Object.entries(english)
      .filter(([key]) => inNormalScope(key))
      .flatMap(([key, text]) => normalModeCopyViolations(text).map((word) => `${key}: ${word}`));
    expect(offending).toEqual([]);
  });

  it("has no retired word in Chinese normal-mode copy", () => {
    const offending = Object.entries(chinese)
      .filter(([key]) => inNormalScope(key))
      .flatMap(([key, text]) => {
        const bad = [...normalModeCopyViolations(text), ...retiredChineseCopyViolations(text)];
        return bad.map((word) => `${key}: ${word}`);
      });
    expect(offending).toEqual([]);
  });

  it("catches every forbidden word and does not falsely flag the allowed list or product names", () => {
    for (const word of FORBIDDEN_NORMAL_MODE_COPY) expect(normalModeCopyViolations(`Say ${word} here`), word).toContain(word);
    for (const good of [
      "Claude, DeepSeek, OpenAI, Gemini and Grok are product names",
      "A bot uses AI with 技能, 自动化 and 访问密钥",
      "Preview steps (read-only)",
      "Context {tokens} ({percent}% of {window})",
      "Use AgentMail or agent-browser with AgentPhone",
    ]) {
      expect(normalModeCopyViolations(good), good).toEqual([]);
    }
    expect(retiredChineseCopyViolations("机器人按例行任务执行")).toEqual(["例行任务", "机器人"]);
    expect(retiredChineseCopyViolations("这个是 bot 的自动化，用访问密钥连接")).toEqual([]);
  });

  it("keeps the six groups and Settings jargon on one term in English and Chinese", () => {
    expect([english["botPanel.page.canvas"], chinese["botPanel.page.canvas"]]).toEqual(["Preview steps (read-only)", "预览步骤（不执行）"]);
    expect([english["botSettings.simple.skills"], chinese["botSettings.simple.skills"]]).toEqual(["Skills", "技能"]);
    expect([english["botSettings.simple.routines"], chinese["botSettings.simple.routines"]]).toEqual(["Automations", "自动化"]);
    expect([english["botPanel.appsRow"], chinese["botPanel.appsRow"]]).toEqual(["Connected apps", "连接的应用"]);
    expect([english["botPanel.library.apps"], chinese["botPanel.library.apps"]]).toEqual(["Published apps", "发布的应用"]);
    expect([english["settings.page.app"], chinese["settings.page.app"]]).toEqual(["This app", "这个应用"]);
    expect([english["botPanel.tab.library"], chinese["botPanel.tab.library"]]).toEqual(["Library", "资料库"]);
    expect([english["settings.section.vault"], chinese["settings.section.vault"]]).toEqual(["Account & keys", "账号与密钥"]);
    expect([english["settings.page.spending"], chinese["settings.page.spending"]]).toEqual(["Usage & spending", "用量与花费"]);
    expect([english["settings.advancedMode.title"], chinese["settings.advancedMode.title"]]).toEqual(["More settings", "更多设置"]);
    expect([english["settings.ai.otherServices"], chinese["settings.ai.otherServices"]]).toEqual(["Voices, computers, apps and images", "语音、电脑、应用和图片"]);
    expect([english["model.simple.model"], chinese["model.simple.model"]]).toEqual(["Which AI", "哪个 AI"]);
    expect([english["model.simple.apiKey"], chinese["model.simple.apiKey"]]).toEqual(["Access key", "访问密钥"]);
    expect([english["keys.purpose.deepseek"], chinese["keys.purpose.deepseek"]]).toEqual(["DeepSeek", "DeepSeek"]);
  });
});
