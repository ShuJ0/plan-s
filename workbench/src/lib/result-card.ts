// Result card v0: the one card a person sees after a task produces something. It is derived from the
// conversation's existing result rows (an HTML page, a data result, or a finished text reply); no new store.
import type { Message } from "@/state/store";

export type ResultCardKind = "page" | "table" | "text";
export type ResultDataKind = "table" | "chart" | "text";

export interface ResultCardModel {
  messageId: string;
  kind: ResultCardKind;
  /** The bot's name for the result. Empty when the row has no title; the card localizes a fallback. */
  name: string;
  /** One line saying what was made. Empty when it has to be assembled from the kind. */
  summary: string;
  /** The text the method shelf stages when the person confirms "save as method". */
  methodText: string;
  /** The person's request that produced this result; null when there is none (a rerun is then unavailable). */
  taskText: string | null;
  rev: number;
  dataKind?: ResultDataKind;
  dataCardId?: string;
}

const cardsCache = new WeakMap<readonly Message[], { botId: string; cards: Map<string, ResultCardModel> }>();
const modelPool = new Map<string, ResultCardModel>();

function sameModel(left: ResultCardModel, right: ResultCardModel): boolean {
  return left.messageId === right.messageId && left.kind === right.kind && left.name === right.name
    && left.summary === right.summary && left.methodText === right.methodText && left.taskText === right.taskText
    && left.rev === right.rev && left.dataKind === right.dataKind && left.dataCardId === right.dataCardId;
}

function pooledModel(botId: string, model: ResultCardModel): ResultCardModel {
  const key = `${botId}:${model.messageId}`;
  const previous = modelPool.get(key);
  if (previous && sameModel(previous, model)) return previous;
  modelPool.set(key, model);
  if (modelPool.size > 4_000) modelPool.clear();
  return model;
}

const oneLine = (value: string, max: number): string => {
  const flat = value.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

const cleanTitle = (value: unknown): string => {
  if (typeof value !== "string") return "";
  return oneLine(value.replace(/^#+\s*/, ""), 80);
};

/** The first meaningful line of a text reply, used as the bot-proposed result name. */
export function textResultName(text: string): string {
  const line = text.split(/\r?\n/).map((part) => part.trim()).find(Boolean) ?? "";
  const plain = line
    .replace(/^#{1,6}\s+/, "")
    .replace(/^>\s*/, "")
    .replace(/^[-*+]\s+/, "")
    .replace(/^\d+[.)]\s+/, "")
    .replace(/[*_`~]/g, "");
  return oneLine(plain, 60);
}

/** One line saying what the text reply did. */
export function textResultSummary(text: string): string {
  const lines = text.split(/\r?\n/).map((part) => part.trim()).filter(Boolean)
    .map((line) => line.replace(/^#{1,6}\s+/, "").replace(/^>\s*/, "").replace(/^[-*+]\s+/, "").replace(/^\d+[.)]\s+/, ""));
  const first = lines[0] ?? "";
  const body = lines.length > 1 && first.length <= 60 ? lines.slice(1) : lines;
  return oneLine(body.join(" "), 140);
}

function userRequestBefore(messages: readonly Message[], index: number): string | null {
  for (let i = index - 1; i >= 0; i -= 1) {
    const message = messages[i]!;
    if (message.role !== "user") continue;
    if (message.from || message.comm || message.automation) continue;
    const text = typeof message.text === "string" ? message.text.trim() : "";
    if (text) return text;
  }
  return null;
}

/** Every result card in a transcript, keyed by the message that carries the result.
 *
 * A task's page/table result wins over its closing text, so one task shows one card instead of a card plus a
 * duplicate bubble card. Room messages from another bot and automated rows never become cards. */
export function deriveResultCards(messages: readonly Message[], botId: string): Map<string, ResultCardModel> {
  const cached = cardsCache.get(messages);
  if (cached && cached.botId === botId) return cached.cards;
  const candidates: Array<{ model: ResultCardModel; requestKey: string | null; artifact: boolean }> = [];
  let requestKey: string | null = null;
  let requestText: string | null = null;
  for (let i = 0; i < messages.length; i += 1) {
    const message = messages[i]!;
    if (message.role === "user") {
      if (!message.from && !message.comm && !message.automation) {
        const text = typeof message.text === "string" ? message.text.trim() : "";
        if (text) { requestKey = message.id; requestText = text; }
      }
      continue;
    }
    if (message.role !== "bot" || message.automation) continue;
    if (message.from && message.from.botId !== botId) continue;
    const taskText = requestText ?? userRequestBefore(messages, i);
    if (message.kind === "app" && message.app?.source === "html" && !message.template) {
      const name = cleanTitle(message.app.title);
      candidates.push({
        model: pooledModel(botId, {
          messageId: message.id,
          kind: "page",
          name,
          summary: "",
          methodText: (message.text ?? "").trim() || name,
          taskText,
          rev: message.app.rev ?? 0,
        }),
        requestKey,
        artifact: true,
      });
      continue;
    }
    if (message.dataResult) {
      const name = cleanTitle(message.dataResult.title);
      candidates.push({
        model: pooledModel(botId, {
          messageId: message.id,
          kind: "table",
          dataKind: message.dataResult.kind,
          dataCardId: message.dataResult.cardId,
          name,
          summary: oneLine(typeof message.text === "string" ? message.text : "", 140),
          methodText: [name, typeof message.text === "string" ? message.text.trim() : "", message.dataResult.sql ?? ""].filter(Boolean).join("\n"),
          taskText,
          rev: 0,
        }),
        requestKey,
        artifact: true,
      });
      continue;
    }
    if (message.kind === "text" && message.turnTerminal === true && !message.template && !message.publishedPage && typeof message.text === "string" && message.text.trim()) {
      const text = message.text.trim();
      candidates.push({
        model: pooledModel(botId, {
          messageId: message.id,
          kind: "text",
          name: textResultName(text),
          summary: textResultSummary(text),
          methodText: text,
          taskText,
          rev: 0,
        }),
        requestKey,
        artifact: false,
      });
    }
  }
  const artifactRequests = new Set(candidates.filter((candidate) => candidate.artifact && candidate.requestKey).map((candidate) => candidate.requestKey!));
  const cards = new Map<string, ResultCardModel>();
  for (const candidate of candidates) {
    if (!candidate.artifact && candidate.requestKey && artifactRequests.has(candidate.requestKey)) continue;
    cards.set(candidate.model.messageId, candidate.model);
  }
  cardsCache.set(messages, { botId, cards });
  return cards;
}

export function resultCardFor(messages: readonly Message[], botId: string, messageId: string): ResultCardModel | undefined {
  return deriveResultCards(messages, botId).get(messageId);
}
