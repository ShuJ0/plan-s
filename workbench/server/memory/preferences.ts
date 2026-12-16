// Deterministic supersede semantics for the shared user-bank `preferences` document.
// One preference per line. Writing a new preference on the same topic replaces the earlier
// line(s); unrelated topics stay in the document. Topic keys are derived from the content
// (explicit label > domain keywords > shared frame/overlap) so the document remains readable.

export interface PreferenceMerge {
  topic: string;
  changed: boolean;
  idempotent: boolean;
  active: string[];
  superseded: string[];
  text: string;
}

interface TopicFeatures {
  key: string;
  category?: string;
  label?: string;
  frame?: string;
}

const GENERIC_LABELS = new Set([
  "偏好", "偏好是", "我的偏好", "用户偏好", "个人偏好", "习惯", "设置", "设定", "记住", "请记住",
  "preference", "preferences", "prefer", "prefers", "like", "likes", "note", "memory",
]);

const CATEGORY_RULES: ReadonlyArray<{ key: string; pattern: RegExp }> = [
  {
    key: "reply_language",
    pattern: /(?:回复|回答|答复|说话|交流|沟通)(?:的)?(?:语言|用词|语种)|(?:用|以|说|讲)(?:中文|英文|英语|日文|日语|法文|法语|德文|德语|西班牙文|西班牙语|韩文|韩语|粤语|普通话)|(?:中文|英文|英语|日文|日语|法文|法语|德文|德语|韩文|韩语)(?:回复|回答|交流|沟通|优先)|\b(?:reply|respond|answer|speak|write|talk)\b.{0,16}\b(?:chinese|english|japanese|french|german|spanish|korean|mandarin|cantonese)\b|\b(?:language|locale)\b/i,
  },
  {
    key: "reply_style",
    pattern: /(?:回复|回答|答复)(?:的)?(?:风格|方式|长度|长度偏好|详略)|(?:先给|先说|直接给)(?:结论|答案)|结论先行|(?:简洁|简短|精炼|详细|详尽|啰嗦|冗长|一句话|三句话|五句话|要点|分点)|\b(?:concise|verbose|brief|detailed|brevity)\b/i,
  },
  {
    key: "diet",
    pattern: /(?:饮食|口味|食物|吃的|忌口)|不吃|爱吃|喜欢吃|喜欢喝|不喝|素食|纯素|香菜|咖啡|茶|果汁|牛奶|海鲜|吃辣|不吃辣|辣|甜食|\b(?:diet|food|eat|drink|vegetarian|vegan|coffee|tea|spicy|alcohol)\b/i,
  },
  {
    key: "format",
    pattern: /(?:格式|排版|markdown|列表|表格|代码块|\bformat\b|\btable\b|\bbullets?\b)/i,
  },
  {
    key: "address",
    pattern: /(?:称呼|叫我|喊我|昵称|怎么叫|名字|姓名|\baddress me\b|\bcall me\b|\bnickname\b|\bmy name\b)/i,
  },
  {
    key: "tone",
    pattern: /(?:语气|口吻|态度|正式|随意|幽默|严肃|温和|\btone\b|\bformal\b|\bcasual\b|\bhumou?r\b)/i,
  },
  {
    key: "color",
    pattern: /(?:颜色|色系|喜欢.{0,8}(?:红|蓝|绿|黄|黑|白|紫|粉|橙|灰)色|\bcolou?r\b)/i,
  },
  {
    key: "pets",
    pattern: /(?:宠物|猫|狗|兔|仓鼠|\bpet\b|\bcat\b|\bdog\b|\brabbit\b)/i,
  },
  {
    key: "media",
    pattern: /(?:音乐|歌曲|电影|电视剧|追剧|阅读|书籍|游戏|动漫|\bmusic\b|\bmovie\b|\bfilm\b|\bbook\b|\bgame\b|\banime\b)/i,
  },
  {
    key: "schedule",
    pattern: /(?:作息|睡觉|起床|工作时间|下班|安静时段|勿扰|晚上|早上|\bschedule\b|\bquiet hours\b|\bsleep\b|\bwork hours\b)/i,
  },
  {
    key: "travel",
    pattern: /(?:旅行|旅游|出差|\btravel\b)/i,
  },
  {
    key: "tech",
    pattern: /(?:编辑器|操作系统|编程语言|终端|开发工具|\bshell\b|\beditor\b|\blinux\b|\bmacos\b|\bwindows\b|\bvim\b|\bemacs\b|\bvscode\b|\bpython\b|\btypescript\b|\brust\b)/i,
  },
];

const FRAME_PATTERN = /^(?:(?:用户|我|本人|请|希望|你)\s*)?(?:(?:现在|目前|当前|以后|之后|从现在起|一直以来|平时|一般|通常|总是|一直|真的|主要|最|更|比较|很|特别|其实|还是|已经|不再)\s*)*(?:喜欢|偏好|偏爱|爱|讨厌|不喜欢|不爱|不想|不要|不吃|不喝|不抽|不熬夜|回复|回答|说话|使用|用|希望|想要|想|要|叫|称呼|请|别|\bprefers?\b|\blikes?\b|\bloves?\b|\bhates?\b|\bwants?\b|\buses?\b|\breply\b|\brespond\b|\banswer\b|\bspeak\b)(?:\s*(?:用|以|说|讲|喝|吃|穿|看|听|玩|去|在|把))?\s*/u;

const GENERIC_BIGRAMS = new Set([
  "用户", "现在", "目前", "当前", "以后", "之后", "喜欢", "偏好", "偏爱", "讨厌", "希望", "想要",
  "回复", "回答", "说话", "使用", "比较", "特别", "其实", "还是", "已经", "不再", "不要", "不喜欢",
  "一直", "平时", "一般", "通常", "总是", "真的", "主要", "我的", "本人", "我们", "请记", "记住",
  "prefer", "prefers", "like", "likes", "user", "currently", "favorite", "favourite", "please",
]);

function stripMarkers(raw: string): string {
  let text = raw.replace(/^\ufeff/, "").trim();
  for (;;) {
    const match = text.match(/^(?:[（([【][^）)\]】]{1,80}[）)\]】]\s*)/u);
    if (!match) break;
    text = text.slice(match[0].length).trimStart();
  }
  return text;
}

function normalizeEntry(raw: string): string {
  return raw.replace(/\r?\n/g, " ").replace(/[ \t\f\v]+/g, " ").trim();
}

function canonical(raw: string): string {
  return normalizeEntry(stripMarkers(raw))
    .toLowerCase()
    .replace(/[，。！？；：、,.!?;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeLabel(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[（()）[\]【】]/g, " ")
    .replace(/^(?:我的|用户的?|本人的?)\s*/u, "")
    .replace(/\s+/g, " ")
    .trim();
}

function labelOf(raw: string): string | undefined {
  const text = stripMarkers(raw);
  const match = text.match(/^([^:：]{1,24})[:：]\s*\S/u);
  if (!match) return undefined;
  const label = normalizeLabel(match[1]!);
  if (!label || GENERIC_LABELS.has(label)) return undefined;
  return label;
}

function categoryOf(text: string): string | undefined {
  for (const rule of CATEGORY_RULES) if (rule.pattern.test(text)) return rule.key;
  return undefined;
}

function frameOf(raw: string): string | undefined {
  const match = canonical(raw).match(FRAME_PATTERN);
  if (!match) return undefined;
  const frame = match[0].replace(/\s+/g, " ").trim();
  if (!frame || frame.length > 24) return undefined;
  return frame;
}

function featuresOf(raw: string): TopicFeatures {
  const label = labelOf(raw);
  const category = categoryOf(normalizeEntry(stripMarkers(raw))) ?? (label ? categoryOf(label) : undefined);
  if (category) return { key: `category:${category}`, category, ...(label ? { label } : {}) };
  if (label) return { key: `label:${label}`, label };
  const frame = frameOf(raw);
  if (frame) return { key: `frame:${frame}`, frame };
  return { key: `text:${canonical(raw)}` };
}

function distinctiveBigrams(raw: string): Set<string> {
  const text = canonical(raw).replace(/[^\p{L}\p{N}]+/gu, "");
  const out = new Set<string>();
  if (!text) return out;
  const hasCjk = /[\u3400-\u9fff]/u.test(text);
  if (hasCjk) {
    for (let index = 0; index < text.length - 1; index += 1) {
      const gram = text.slice(index, index + 2);
      if (!GENERIC_BIGRAMS.has(gram)) out.add(gram);
    }
  } else {
    for (const word of text.split(/[^\p{L}\p{N}]+/u)) {
      if (word.length >= 2 && !GENERIC_BIGRAMS.has(word)) out.add(word);
    }
  }
  return out;
}

function contentCore(raw: string): string {
  let text = canonical(raw);
  const frame = canonical(raw).match(FRAME_PATTERN);
  if (frame) text = text.slice(frame[0].length);
  return text.replace(/[^\p{L}\p{N}]+/gu, "");
}

/** True when two preference lines address the same topic and the newer one should supersede the older. */
export function samePreferenceTopic(older: string, newer: string): boolean {
  const a = featuresOf(older);
  const b = featuresOf(newer);
  if (a.label && b.label) {
    if (a.label === b.label) return true;
    if (a.category && b.category) return a.category === b.category;
    return false;
  }
  if (a.category && b.category) return a.category === b.category;
  if (a.category || b.category) {
    const olderCore = contentCore(older);
    const newerCore = contentCore(newer);
    if (olderCore.length >= 2 && newerCore.includes(olderCore)) return true;
    if (newerCore.length >= 2 && olderCore.includes(newerCore)) return true;
    return false;
  }
  const olderCore = contentCore(older);
  const newerCore = contentCore(newer);
  if (olderCore.length >= 2 && newerCore.includes(olderCore)) return true;
  if (newerCore.length >= 2 && olderCore.includes(newerCore)) return true;
  const left = distinctiveBigrams(older);
  const right = distinctiveBigrams(newer);
  let shared = 0;
  for (const gram of left) if (right.has(gram)) shared += 1;
  if (shared >= 2) return true;
  if (a.frame && b.frame && a.frame === b.frame) return true;
  return false;
}

export function parsePreferenceLines(text: string | null | undefined): string[] {
  if (!text) return [];
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = normalizeEntry(raw);
    if (!line) continue;
    const key = line.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(line);
  }
  return lines;
}

export function resolvePreferenceTopic(content: string): string {
  return featuresOf(content).key;
}

/** Merge a new preference line into the existing document text. Pure and deterministic. */
export function mergePreferences(existingText: string | null | undefined, incomingContent: string): PreferenceMerge {
  const incoming = normalizeEntry(incomingContent);
  const entries = parsePreferenceLines(existingText);
  const rawLines = (existingText ?? "").split(/\r?\n/).map(normalizeEntry).filter(Boolean);
  const incomingKey = incoming.toLowerCase();
  const duplicate = entries.some((entry) => entry.toLowerCase() === incomingKey);
  const hadDuplicates = rawLines.length !== entries.length;
  const topic = resolvePreferenceTopic(incoming);
  if (duplicate && !hadDuplicates) {
    return { topic, changed: false, idempotent: true, active: entries, superseded: [], text: entries.join("\n") };
  }
  if (duplicate) {
    return { topic, changed: true, idempotent: true, active: entries, superseded: [], text: entries.join("\n") };
  }
  const superseded: string[] = [];
  const kept: string[] = [];
  for (const entry of entries) {
    if (samePreferenceTopic(entry, incoming)) superseded.push(entry);
    else kept.push(entry);
  }
  const active = [...kept, incoming];
  return { topic, changed: true, idempotent: false, active, superseded, text: active.join("\n") };
}
