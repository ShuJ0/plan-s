import { useCallback, useEffect, useMemo, useState } from "react";
import { BookOpen, Globe, Repeat, Sparkles, Zap } from "lucide-react";

import { activeLocale, t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { usePageOpener } from "@/lib/page-open";
import { api, type Bot } from "@/state/store";
import { useStoreDispatch } from "@/state/store-select";
import { NoteRow } from "./rows";

import type { MethodCard, MethodKind, MethodShelfSnapshot } from "../../../shared/methods";

interface InvokeAnswer {
  action?: "chat" | "routine" | "page";
  text?: string;
  url?: string;
  runId?: string;
  method?: MethodCard | null;
  error?: string;
}

interface DraftAnswer {
  draft: { id: string; name: string; handle: string; preview: string; status: "pending" };
}

const KIND_LABEL: Record<MethodKind, LocaleKey> = {
  skill: "botPanel.methods.kind.skill",
  burger: "botPanel.methods.kind.skill",
  "saved-step": "botPanel.methods.kind.savedStep",
  routine: "botPanel.methods.kind.automation",
  "published-app": "botPanel.methods.kind.publishedApp",
};

const SOURCE_LABEL: Record<MethodCard["source"], LocaleKey> = {
  made: "botPanel.methods.source.made",
  imported: "botPanel.methods.source.imported",
  learned: "botPanel.methods.source.learned",
};

const KindIcon = ({ kind }: { kind: MethodKind }) => {
  if (kind === "skill" || kind === "burger") return <BookOpen size={15} aria-hidden="true" />;
  if (kind === "saved-step") return <Repeat size={15} aria-hidden="true" />;
  if (kind === "routine") return <Zap size={15} aria-hidden="true" />;
  if (kind === "published-app") return <Globe size={15} aria-hidden="true" />;
  return <Sparkles size={15} aria-hidden="true" />;
};

function formatUsedAt(ts: number | null): string {
  if (ts === null) return t("botPanel.methods.never");
  try {
    return new Intl.DateTimeFormat(activeLocale(), { dateStyle: "medium", timeStyle: "short" }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleString();
  }
}

export function MethodsPage({ bot }: { bot: Bot }) {
  const dispatch = useStoreDispatch();
  const openPage = usePageOpener();
  const [snapshot, setSnapshot] = useState<MethodShelfSnapshot | null>(null);
  const [coldOnly, setColdOnly] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftAnswer["draft"] | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);

  const load = useCallback(() => {
    api<MethodShelfSnapshot>(`/api/bots/${encodeURIComponent(bot.id)}/methods`)
      .then((answer) => {
        if (Array.isArray(answer?.methods)) setSnapshot(answer);
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : t("botPanel.methods.loadFailed")));
  }, [bot.id]);

  useEffect(() => { load(); }, [load]);

  const latestReply = useMemo(() => {
    const messages = bot.messages ?? [];
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]!;
      if (message.role === "bot" && message.kind === "text" && typeof message.text === "string" && message.text.trim()) return message.text.trim();
    }
    return "";
  }, [bot.messages]);

  const methods = snapshot?.methods ?? [];
  const visible = coldOnly ? methods.filter((method) => method.cold) : methods;

  const invoke = (method: MethodCard) => {
    if (busy) return;
    setBusy(method.handle);
    setError(null);
    setNote(null);
    api<InvokeAnswer>(`/api/bots/${encodeURIComponent(bot.id)}/methods/${encodeURIComponent(method.handle)}/invoke`, { method: "POST" })
      .then((answer) => {
        if (answer.action === "chat" && typeof answer.text === "string" && answer.text.trim()) {
          dispatch({ type: "send", botId: bot.id, threadId: bot.threadId, text: answer.text });
        } else if (answer.action === "page" && typeof answer.url === "string") {
          openPage(answer.url);
        } else if (answer.action === "routine") {
          setNote(t("botPanel.methods.started"));
        }
        if (answer.method) {
          setSnapshot((current) => {
            if (!current) return current;
            const next = current.methods.map((card) => card.handle === answer.method!.handle ? answer.method! : card);
            return { ...current, methods: next, coldCount: next.filter((card) => card.cold).length };
          });
        }
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : t("botPanel.methods.invokeFailed")))
      .finally(() => setBusy(null));
  };

  const propose = () => {
    if (!latestReply || savingDraft) return;
    setSavingDraft(true);
    setError(null);
    api<DraftAnswer>(`/api/bots/${encodeURIComponent(bot.id)}/methods/draft`, {
      method: "POST",
      body: JSON.stringify({ text: latestReply }),
    })
      .then((answer) => { if (answer?.draft?.id) setDraft(answer.draft); })
      .catch((cause) => setError(cause instanceof Error ? cause.message : t("botPanel.methods.saveFailed")))
      .finally(() => setSavingDraft(false));
  };

  const confirmDraft = () => {
    if (!draft || savingDraft) return;
    setSavingDraft(true);
    api<{ skill?: unknown; handle?: string }>(`/api/bots/${encodeURIComponent(bot.id)}/methods/draft/${encodeURIComponent(draft.id)}/confirm`, { method: "POST" })
      .then(() => {
        setDraft(null);
        setNote(t("botPanel.methods.saved"));
        load();
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : t("botPanel.methods.saveFailed")))
      .finally(() => setSavingDraft(false));
  };

  const cancelDraft = () => {
    if (!draft) return;
    const id = draft.id;
    setDraft(null);
    api(`/api/bots/${encodeURIComponent(bot.id)}/methods/draft/${encodeURIComponent(id)}/cancel`, { method: "POST" }).catch(() => {});
  };

  return (
    <div data-methods-shelf="" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          data-method-cold-filter=""
          aria-pressed={coldOnly}
          onClick={() => setColdOnly((on) => !on)}
          className={`rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors ${coldOnly ? "bg-ink text-app" : "bg-ink/[0.06] text-ink-secondary hover:text-ink"}`}
        >
          {t("botPanel.methods.coldOnly")}{snapshot ? ` (${snapshot.coldCount})` : ""}
        </button>
        <button
          type="button"
          data-method-save=""
          disabled={!latestReply || savingDraft}
          onClick={propose}
          className="rounded-lg bg-ink px-3 py-1.5 text-[12px] font-medium text-app hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {t("botPanel.methods.saveAsCard")}
        </button>
      </div>
      {!latestReply && <NoteRow>{t("botPanel.methods.saveUnavailable")}</NoteRow>}
      {draft && (
        <section data-method-draft="" data-proposed-name={draft.name} className="rounded-xl border border-hairline/60 bg-card p-3">
          <div className="text-[12px] text-ink-secondary">{t("botPanel.methods.proposedByBot")}</div>
          <div className="mt-1 text-[15px] font-semibold text-ink">{draft.name}</div>
          <pre data-method-preview="" className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap rounded-lg bg-inset p-2 text-[11px] text-ink-secondary">{draft.preview}</pre>
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" data-method-cancel="" onClick={cancelDraft} className="rounded-lg px-3 py-1.5 text-[12px] text-ink-secondary hover:bg-raised hover:text-ink">{t("botPanel.methods.cancel")}</button>
            <button type="button" data-method-confirm="" disabled={savingDraft} onClick={confirmDraft} className="rounded-lg bg-ink px-3 py-1.5 text-[12px] font-medium text-app hover:brightness-110 disabled:opacity-40">{t("botPanel.methods.confirm")}</button>
          </div>
        </section>
      )}
      {error && <div role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-[12px] text-danger">{error}</div>}
      {note && <div role="status" className="text-[12px] text-ink-secondary">{note}</div>}
      {snapshot && visible.length === 0 ? (
        <p data-method-empty="" className="px-2 py-6 text-center text-[13px] text-ink-tertiary">
          {coldOnly ? t("botPanel.methods.coldEmpty") : t("botPanel.methods.empty")}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {visible.map((method) => (
            <button
              key={method.handle}
              type="button"
              data-method-card={method.handle}
              data-method-kind={method.kind}
              data-method-source={method.source}
              data-method-cold={method.cold ? "1" : "0"}
              data-method-last-used={method.lastUsedAt === null ? "never" : String(method.lastUsedAt)}
              disabled={busy === method.handle}
              onClick={() => invoke(method)}
              className="flex w-full items-start gap-3 rounded-xl border border-hairline/50 bg-card px-3 py-2.5 text-left transition hover:border-accent/50 hover:bg-raised/40 disabled:opacity-60"
            >
              <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-ink/[0.05] text-ink-secondary"><KindIcon kind={method.kind} /></span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate text-[14px] font-medium text-ink">{method.name}</span>
                  {method.kind === "burger" && <span className="rounded-full bg-ink/[0.06] px-1.5 py-0.5 text-[10px] text-ink-secondary">{t("botPanel.methods.multiStep")}</span>}
                  {method.cold && <span data-method-cold-badge="" className="rounded-full bg-accent/10 px-1.5 py-0.5 text-[10px] text-accent">{t("botPanel.methods.cold")}</span>}
                </span>
                <span className="mt-0.5 block truncate text-[12px] text-ink-secondary">{t(KIND_LABEL[method.kind])} · {t(SOURCE_LABEL[method.source])}</span>
                {method.description && <span className="mt-1 block truncate text-[12px] text-ink-tertiary">{method.description}</span>}
                <span data-method-used="" className="mt-1 block text-[11px] text-ink-tertiary">{t("botPanel.methods.lastUsed", { time: formatUsedAt(method.lastUsedAt) })}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
