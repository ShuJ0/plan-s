import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import en from "@/locales/en.json";
import zh from "@/locales/zh.json";

const panelDir = join(__dirname);

/** Every file that draws the canvas itself: the board, its cards, and the panel that opens it. */
const canvasChrome = [
  "CanvasPage.tsx",
  "CanvasEntry.tsx",
  "canvas-proto/layout-a.tsx",
  "canvas-proto/parts.tsx",
];

const canvasCopy = (pack: Record<string, string>) =>
  Object.entries(pack).filter(([key]) => key.startsWith("botCanvas.") || key.startsWith("botPanel.page.canvas") || key === "botPanel.section.canvas");

describe("the canvas only previews", () => {
  it("keeps run wording out of the files that draw it", () => {
    for (const file of canvasChrome) {
      const source = readFileSync(join(panelDir, file), "utf8");
      expect(source, file).not.toMatch(/运行|完成|\bRun\b/);
    }
  });

  it("has no run control left on the board", () => {
    const page = readFileSync(join(panelDir, "CanvasPage.tsx"), "utf8");
    expect(page).not.toContain("data-canvas-run");
    expect(page).not.toContain("startRun");
    expect(page).not.toContain("runState");
  });

  it("names the preview and its exit without promising a run, in English and Chinese", () => {
    for (const [code, pack] of [["en", en], ["zh", zh]] as const) {
      for (const [key, value] of canvasCopy(pack as Record<string, string>)) {
        expect(value, `${code}: ${key}`).not.toMatch(/运行|完成|\bRun\b/);
      }
    }
    expect(zh["botPanel.page.canvas"]).toBe("预览步骤（不执行）");
    expect(zh["botPanel.section.canvas"]).toBe("预览");
  });
});
