import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { api, type Message } from "@/state/store";
import { useStoreDispatch } from "@/state/store-select";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { copyText } from "@/lib/copy-text";
import { resultCardFor, type ResultCardModel } from "@/lib/result-card";
import { DATA_ROUTES, type DataPage } from "../../shared/data-surface";
import { usePageSave } from "./app/PageTools";
import { ResultCardEmbedContext, type ResultCardEmbed } from "./result-card-context";
import { ASK_CHIP, ASK_CHIP_IDLE } from "./AskCard";

interface MethodDraft {
  id: string;
  name: string;
  handle: string;
  preview: string;
  status: "pending";
}

const ACTION = cn(ASK_CHIP, ASK_CHIP_IDLE, "whitespace-nowrap");
const SECONDARY = "flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-[12px] text-ink hover:bg-inset disabled:opacity-40";
const SVG = { width: 13, height: 13, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

const playGlyph = () => <svg {...SVG}><polygon points="6 3 20 12 6 21 6 3" /></svg>;
const bookmarkGlyph = () => <svg {...SVG}><path d="M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" /></svg>;
const moreGlyph = () => <svg {...SVG}><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></svg>;
const downloadGlyph = () => <svg {...SVG}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>;
const copyGlyph = () => <svg {...SVG}><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>;
const closeGlyph = () => <svg {...SVG}><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>;
const spinGlyph = () => <svg {...SVG} className="animate-spin"><path d="M21 12a9 9 0 1 1-6.2-8.6" /></svg>;

export interface ResultCardParts {
  frame(children: ReactNode): ReactNode;
}

/** The card chrome and actions as a hook + frame, so a text result can sit inside Bubble without adding a
 * component fiber to every saved row. All hooks run even without a model; frame is only called for a result. */
export function useResultCardParts({ botId, threadId, message, model, dispatch }: {
  botId: string;
  threadId: string;
  message: Message;
  model: ResultCardModel | undefined;
  dispatch: ReturnType<typeof useStoreDispatch>;
}): ResultCardParts | null {
  const [pageOpen, setPageOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [readerOpen, setReaderOpen] = useState(false);
  const [draft, setDraft] = useState<MethodDraft | null>(null);
  const [busy, setBusy] = useState<"draft" | "confirm" | "cancel" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tablePage, setTablePage] = useState<DataPage | null>(null);
  const fallbackName = !model ? ""
    : model.kind === "page"
      ? t("chat.resultCard.defaultName.page")
      : model.kind === "table"
        ? (model.dataKind === "chart" ? t("chat.resultCard.defaultName.chart") : t("chat.resultCard.defaultName.table"))
        : t("chat.resultCard.defaultName.result");
  const name = model ? model.name || fallbackName : "";
  const save = usePageSave(threadId, message.id, name);
  const embed = useMemo<ResultCardEmbed>(() => ({ embedded: true, open: pageOpen, setOpen: setPageOpen }), [pageOpen]);

  useEffect(() => {
    if (!model || model.kind !== "table" || model.dataKind === "chart" || !model.dataCardId) return undefined;
    const controller = new AbortController();
    setTablePage(null);
    api<DataPage>(DATA_ROUTES.page(message.dataResult?.botId || botId), {
      method: "POST",
      body: JSON.stringify({ cardId: model.dataCardId, offset: 0, limit: 5 }),
      signal: controller.signal,
    })
      .then((answer) => { if (!controller.signal.aborted) setTablePage(answer); })
      .catch(() => {});
    return () => controller.abort();
  }, [botId, message.dataResult?.botId, message.id, model?.kind, model?.dataKind, model?.dataCardId]);

  if (!model) return null;

  const fallbackSummary = model.kind === "page"
    ? t("chat.resultCard.summary.page", { name })
    : model.kind === "table"
      ? (model.dataKind === "chart" ? t("chat.resultCard.summary.chart", { name }) : t("chat.resultCard.summary.table", { name }))
      : t("chat.resultCard.summary.text", { name });
  const summary = model.summary || fallbackSummary;
  const canOpenPage = model.kind === "page" && Boolean(message.app?.doc);

  const openResult = () => {
    if (model.kind === "page") {
      if (canOpenPage) setPageOpen((open) => !open);
      return;
    }
    if (model.kind === "text") {
      setReaderOpen(true);
      return;
    }
    const result = message.dataResult;
    if (result) dispatch({ type: "openDataResult", botId: result.botId, cardId: result.cardId });
  };

  const rerun = () => {
    if (!model.taskText) return;
    dispatch({ type: "send", botId, threadId, text: model.taskText });
    setNote(t("chat.resultCard.sentAgain"));
  };

  const saveMethod = () => {
    if (busy) return;
    setBusy("draft");
    setError(null);
    setNote(null);
    api<{ draft: MethodDraft }>(`/api/bots/${encodeURIComponent(botId)}/methods/draft`, {
      method: "POST",
      body: JSON.stringify({ text: model.methodText || message.text || name, title: name }),
    })
      .then((answer) => { if (answer?.draft?.id) setDraft(answer.draft); })
      .catch((cause) => setError(cause instanceof Error ? cause.message : t("chat.resultCard.saveFailed")))
      .finally(() => setBusy(null));
  };

  const confirmDraft = () => {
    if (!draft || busy) return;
    setBusy("confirm");
    setError(null);
    api(`/api/bots/${encodeURIComponent(botId)}/methods/draft/${encodeURIComponent(draft.id)}/confirm`, { method: "POST" })
      .then(() => {
        setDraft(null);
        setNote(t("chat.resultCard.saved"));
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : t("chat.resultCard.saveFailed")))
      .finally(() => setBusy(null));
  };

  const cancelDraft = () => {
    if (!draft || busy) return;
    const id = draft.id;
    setDraft(null);
    setBusy("cancel");
    api(`/api/bots/${encodeURIComponent(botId)}/methods/draft/${encodeURIComponent(id)}/cancel`, { method: "POST" })
      .catch(() => {})
      .finally(() => setBusy(null));
  };

  const copyResult = async () => {
    const outcome = await copyText(model.methodText || message.text || summary);
    setMoreOpen(false);
    setNote(outcome === "copied" ? t("chat.resultCard.copied") : outcome === "empty" ? t("chat.resultCard.copyEmpty") : t("chat.resultCard.copyFailed"));
  };

  const saveFile = async () => {
    setMoreOpen(false);
    await save.run(model.rev);
  };

  return {
    frame(children) {
      return (
        <section
          data-result-card={model.kind}
          data-result-message={message.id}
          className="w-full min-w-0 max-w-[var(--chat-prose-max)] overflow-hidden rounded-2xl border border-hairline/50 bg-panel text-start shadow-sm"
        >
          <header className="min-w-0 px-4 pb-2 pt-3.5">
            <div data-result-name className="break-words text-[15px] font-semibold leading-5 text-ink [overflow-wrap:anywhere]">{name}</div>
            <p data-result-summary className="mt-1 break-words text-[13px] leading-[18px] text-ink-secondary [overflow-wrap:anywhere]">{summary}</p>
          </header>
          <div data-result-body className={cn("min-w-0 pb-3", model.kind === "text" ? "px-2" : "px-4")}>
            <ResultCardEmbedContext value={embed}>{children}</ResultCardEmbedContext>
            {model.kind === "table" && model.dataKind !== "chart" && tablePage && tablePage.columns?.length > 0 && (
              <div data-result-table className="max-w-full overflow-x-auto border-t border-hairline/40">
                <table className="w-full max-w-full table-fixed border-collapse text-left text-[12px]">
                  <thead>
                    <tr>
                      {tablePage.columns.map((column) => (
                        <th key={column.name} scope="col" className="truncate border-b border-hairline/40 px-2 py-1.5 font-medium text-ink-secondary">{column.name}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {tablePage.rows.slice(0, 5).map((row, rowIndex) => (
                      <tr key={rowIndex}>
                        {row.map((cell, cellIndex) => (
                          <td key={cellIndex} className="truncate border-b border-hairline/20 px-2 py-1 text-ink">
                            {cell === null || cell === undefined ? "" : String(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 border-t border-ink/[0.08] px-4 py-2.5">
            <button
                type="button"
                data-result-primary="open"
                data-result-open
                aria-pressed={model.kind === "text" ? undefined : pageOpen}
                disabled={model.kind === "page" && !canOpenPage}
                onClick={openResult}
                className={cn(ACTION, "disabled:opacity-40")}
              >
                {playGlyph()}
                {model.kind === "page" && pageOpen ? t("chat.resultCard.close") : t("chat.resultCard.open")}
              </button>
            <button type="button" data-result-primary="save-method" data-result-save-method onClick={saveMethod} disabled={busy === "draft"} className={cn(ACTION, "disabled:opacity-40")}>
              {busy === "draft" ? spinGlyph() : bookmarkGlyph()}
              {t("chat.resultCard.saveMethod")}
            </button>
            <button type="button" data-result-primary="run-again" data-result-run-again onClick={rerun} disabled={!model.taskText} className={cn(ACTION, "disabled:opacity-40")}>
              {playGlyph()}
              {t("chat.resultCard.runAgain")}
            </button>
            <button
              type="button"
              data-result-more-toggle
              aria-haspopup="menu"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((open) => !open)}
              className={ACTION}
            >
              {moreGlyph()}
              {t("chat.resultCard.more")}
            </button>
          </div>
          {moreOpen && (
            <div role="menu" data-result-more className="flex min-w-0 flex-col gap-0.5 border-t border-ink/[0.06] px-2 py-1.5">
              {model.kind === "page" && canOpenPage && (
                <button type="button" role="menuitem" data-result-save-file disabled={save.busy} onClick={() => void saveFile()} className={SECONDARY}>
                  {save.busy ? spinGlyph() : downloadGlyph()}
                  {t("chat.resultCard.saveFile")}
                </button>
              )}
              <button type="button" role="menuitem" data-result-copy onClick={() => void copyResult()} className={SECONDARY}>
                {copyGlyph()}
                {t("chat.resultCard.copy")}
              </button>
            </div>
          )}
          {save.reason && <p role="alert" data-result-error className="border-t border-ink/[0.06] px-4 py-2 text-[12px] text-danger [overflow-wrap:anywhere]">{save.reason}</p>}
          {error && <p role="alert" data-result-error className="border-t border-ink/[0.06] px-4 py-2 text-[12px] text-danger [overflow-wrap:anywhere]">{error}</p>}
          {note && <p role="status" data-result-note className="border-t border-ink/[0.06] px-4 py-2 text-[12px] text-ink-secondary [overflow-wrap:anywhere]">{note}</p>}
          {draft && (
            <section data-result-method-draft data-proposed-name={draft.name} className="min-w-0 border-t border-ink/[0.08] px-4 py-3">
              <div data-result-method-note className="text-[12px] text-ink-secondary">{t("chat.resultCard.botNamed")}</div>
              <div data-result-method-name className="mt-0.5 break-words text-[14px] font-semibold text-ink [overflow-wrap:anywhere]">{draft.name}</div>
              <div className="mt-2 flex flex-wrap justify-end gap-2">
                <button type="button" data-result-method-cancel onClick={cancelDraft} disabled={Boolean(busy)} className="rounded-lg px-3 py-1.5 text-[12px] text-ink-secondary hover:bg-inset hover:text-ink disabled:opacity-40">
                  {t("chat.resultCard.cancel")}
                </button>
                <button type="button" data-result-method-confirm onClick={confirmDraft} disabled={Boolean(busy)} className="rounded-lg bg-ink px-3 py-1.5 text-[12px] font-medium text-app hover:brightness-110 disabled:opacity-40">
                  {t("chat.resultCard.confirm")}
                </button>
              </div>
            </section>
          )}
          {readerOpen && createPortal(
            <div className="ui-scrim fixed inset-0 z-[60] flex items-center justify-center p-3" data-result-reader>
              <div role="dialog" aria-modal="true" aria-label={name} className="flex max-h-[85vh] w-full max-w-[min(760px,100%)] min-w-0 flex-col overflow-hidden rounded-2xl bg-panel shadow-xl">
                <div className="flex min-w-0 items-start gap-3 border-b border-hairline/40 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="break-words text-[15px] font-semibold text-ink [overflow-wrap:anywhere]">{name}</div>
                    <p className="mt-0.5 break-words text-[13px] text-ink-secondary [overflow-wrap:anywhere]">{summary}</p>
                  </div>
                  <button type="button" data-result-reader-close aria-label={t("chat.resultCard.close")} onClick={() => setReaderOpen(false)} className={ACTION}>
                    {closeGlyph()}
                    {t("chat.resultCard.close")}
                  </button>
                </div>
                <div dir="auto" className="min-h-0 min-w-0 overflow-y-auto whitespace-pre-wrap break-words px-4 py-3 text-[14px] leading-relaxed text-ink [overflow-wrap:anywhere]">{model.methodText || message.text || summary}</div>
              </div>
            </div>,
            document.body,
          )}
        </section>
      );
    },
  };
}

export function ResultCard({ botId, threadId, message, model, children }: {
  botId: string;
  threadId: string;
  message: Message;
  model: ResultCardModel;
  children?: ReactNode;
}) {
  const dispatch = useStoreDispatch();
  const parts = useResultCardParts({ botId, threadId, message, model, dispatch });
  return parts ? parts.frame(children) : <>{children}</>;
}

/** Wraps a page or table result row. Text results wrap themselves inside Bubble so its memo stays intact. */
export function withResultCard({ botId, threadId, message, transcript, children }: {
  botId: string;
  threadId: string;
  message: Message;
  transcript: readonly Message[];
  children?: ReactNode;
}): ReactNode {
  const model = resultCardFor(transcript, botId, message.id);
  if (!model || model.kind === "text") return children;
  return <ResultCard botId={botId} threadId={threadId} message={message} model={model}>{children}</ResultCard>;
}
