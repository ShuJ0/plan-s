import { describe, expect, it } from "vitest";
import { mergePreferences, parsePreferenceLines, resolvePreferenceTopic, samePreferenceTopic } from "./preferences.ts";

describe("preferences document supersede semantics", () => {
  it("adds the first preference as the active line", () => {
    const merged = mergePreferences("", "饮食偏好：不吃香菜。");
    expect(merged.changed).toBe(true);
    expect(merged.idempotent).toBe(false);
    expect(merged.active).toEqual(["饮食偏好：不吃香菜。"]);
    expect(merged.superseded).toEqual([]);
    expect(merged.text).toBe("饮食偏好：不吃香菜。");
    expect(merged.topic).toBe("category:diet");
  });

  it("replaces an older same-topic preference and removes it from the active text", () => {
    const merged = mergePreferences("饮食偏好：不吃香菜。", "饮食偏好：现在吃香菜。");
    expect(merged.changed).toBe(true);
    expect(merged.superseded).toEqual(["饮食偏好：不吃香菜。"]);
    expect(merged.active).toEqual(["饮食偏好：现在吃香菜。"]);
    expect(merged.text).toBe("饮食偏好：现在吃香菜。");
    expect(merged.text).not.toContain("不吃香菜");
  });

  it("keeps unrelated topics side by side (diet vs reply language)", () => {
    const first = mergePreferences("", "饮食偏好：不吃香菜。");
    const second = mergePreferences(first.text, "回复语言：中文。");
    expect(second.superseded).toEqual([]);
    expect(second.active).toEqual(["饮食偏好：不吃香菜。", "回复语言：中文。"]);
    const third = mergePreferences(second.text, "回复语言：英文。");
    expect(third.superseded).toEqual(["回复语言：中文。"]);
    expect(third.active).toEqual(["饮食偏好：不吃香菜。", "回复语言：英文。"]);
  });

  it("is idempotent for the same normalized value", () => {
    const existing = "饮食偏好：不吃香菜。";
    const same = mergePreferences(existing, "  饮食偏好：不吃香菜。 ");
    expect(same.changed).toBe(false);
    expect(same.idempotent).toBe(true);
    expect(same.superseded).toEqual([]);
    expect(same.active).toEqual([existing]);
    expect(same.text).toBe(existing);
    const caseOnly = mergePreferences("Prefers concise replies", "prefers concise replies");
    expect(caseOnly.changed).toBe(false);
    expect(caseOnly.idempotent).toBe(true);
  });

  it("A -> B -> C leaves only C current", () => {
    const a = mergePreferences("", "回复语言：中文。");
    const b = mergePreferences(a.text, "回复语言：英文。");
    const c = mergePreferences(b.text, "回复语言：日文。");
    expect(c.active).toEqual(["回复语言：日文。"]);
    expect(c.superseded).toEqual(["回复语言：英文。"]);
    expect(c.text).not.toContain("中文");
    expect(c.text).not.toContain("英文");
  });

  it("detects change-of-mind text that references the old preference", () => {
    const merged = mergePreferences("我喜欢喝乌龙茶。", "我改口了：现在最喜欢红茶，不再喜欢喝乌龙茶。");
    expect(merged.superseded).toEqual(["我喜欢喝乌龙茶。"]);
    expect(merged.active).toEqual(["我改口了：现在最喜欢红茶，不再喜欢喝乌龙茶。"]);
  });

  it("handles reply-style preferences with a synthetic test marker", () => {
    const merged = mergePreferences(
      "（合成测试 #256）偏好：回答先给结论，控制在三句话内。",
      "（合成测试 #256）偏好：回答详细展开，至少五段。",
    );
    expect(merged.topic).toBe("category:reply_style");
    expect(merged.superseded).toEqual(["（合成测试 #256）偏好：回答先给结论，控制在三句话内。"]);
    expect(merged.active).toEqual(["（合成测试 #256）偏好：回答详细展开，至少五段。"]);
  });

  it("handles explicit non-domain topics and English preferences", () => {
    const first = mergePreferences("编辑器：vim", "编辑器：emacs");
    expect(first.topic).toBe("category:tech");
    expect(first.superseded).toEqual(["编辑器：vim"]);
    const second = mergePreferences("通勤方式：地铁", "通勤方式：开车");
    expect(second.topic).toBe("label:通勤方式");
    expect(second.superseded).toEqual(["通勤方式：地铁"]);
    const english = mergePreferences("Reply language: Chinese", "Reply language: English");
    expect(english.topic).toBe("category:reply_language");
    expect(english.superseded).toEqual(["Reply language: Chinese"]);
  });

  it("falls back to overlap/frame when no category or label exists", () => {
    expect(samePreferenceTopic("我最喜欢猫。", "我现在喜欢狗。")).toBe(true);
    expect(samePreferenceTopic("我的通勤方式是地铁。", "我的通勤方式是开车。")).toBe(true);
    expect(samePreferenceTopic("我的通勤方式是地铁。", "我早上七点起床。")).toBe(false);
  });

  it("parses lines, drops blanks and dedupes exact duplicates", () => {
    expect(parsePreferenceLines("\n A \n\nA\nB\n")).toEqual(["A", "B"]);
    const healed = mergePreferences("A\nA", "A");
    expect(healed.changed).toBe(true);
    expect(healed.idempotent).toBe(true);
    expect(healed.text).toBe("A");
  });

  it("derives stable topic keys for the documented domains", () => {
    expect(resolvePreferenceTopic("饮食偏好：喜欢川菜")).toBe("category:diet");
    expect(resolvePreferenceTopic("回复语言：中文")).toBe("category:reply_language");
    expect(resolvePreferenceTopic("回复风格：简洁，先给结论")).toBe("category:reply_style");
    expect(resolvePreferenceTopic("称呼我为老板")).toBe("category:address");
  });
});
