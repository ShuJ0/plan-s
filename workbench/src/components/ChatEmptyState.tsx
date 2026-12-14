import { useId, useState } from "react";
import { ArrowRight, ChevronLeft, PenLine, Sparkles } from "lucide-react";
import { api, type Bot } from "@/state/store";
import { useStoreDispatch } from "@/state/store-select";
import { useAdvancedMode } from "@/lib/interface-mode";
import { t } from "@/lib/i18n";
import { BotAvatar } from "./Avatar";
import { RenameTitle } from "./RenameTitle";
import { desktop } from "@/lib/desktop";
import { restoreComposerDraft } from "@/lib/drafts";
import { DEFAULT_START_TASK, SAMPLE_START_TASKS, type StartSampleTask, type StartTaskType } from "@/lib/start-tasks";

/** A chat with no messages yet: one ready-to-send task, three editable samples, and no blank message box. */
export function EmptyChat({ bot, onStart }: { bot: Bot; onStart?: () => void }) {
  const dispatch = useStoreDispatch();
  const advanced = useAdvancedMode();
  const [editing, setEditing] = useState<StartSampleTask | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const formId = useId();
  const draftId = `bot:${bot.id}:${bot.threadId}`;

  const start = (task: { type: StartTaskType; text: string }) => {
    if (task.type !== "once") return;
    const clean = task.text.trim();
    if (!clean) return;
    restoreComposerDraft(draftId, { text: clean, attachments: [] });
    onStart?.();
  };

  const openSample = (sample: StartSampleTask) => {
    setEditing(sample);
    setValues(Object.fromEntries(sample.fields.map((field) => [field.id, t(field.defaultValueKey)])));
  };

  const sampleValues = editing
    ? Object.fromEntries(editing.fields.map((field) => [field.id, (values[field.id] ?? "").trim()]))
    : {};
  const sampleComplete = editing !== null && editing.fields.every((field) => sampleValues[field.id]);

  const useSample = () => {
    if (!editing || !sampleComplete) return;
    start({ type: editing.type, text: t(editing.promptKey, sampleValues) });
  };

  return (
    <div data-empty-chat className="flex w-full flex-1 flex-col items-center justify-center gap-5 px-1 py-10 text-center">
      <BotAvatar bot={bot} state="idle" size={64} motion="none" motionKey={0} />
      {!advanced ? <div className="text-[17px] font-semibold text-ink">{bot.name}</div> : <RenameTitle
        value={bot.name}
        onCommit={(name) => {
          if (desktop()?.remoteClient?.active) {
            void api(`/api/bots/${bot.id}/profile`, { method: "PATCH", body: JSON.stringify({ name }) })
              .then(({ bot: updated }) => dispatch({ type: "botPatched", bot: updated }))
              .catch((cause) => dispatch({ type: "error", message: cause instanceof Error ? cause.message : String(cause) }));
          } else {
            dispatch({ type: "updateBot", botId: bot.id, patch: { name } });
          }
        }}
        className="text-[17px] font-semibold text-ink"
        inputClassName="rounded bg-inset px-1.5 py-0.5 text-center text-[17px] font-semibold"
      />}
      {bot.description && <div className="max-w-[420px] text-[14px] text-ink-secondary">{bot.description}</div>}
      <div className="max-w-[420px] text-[14px] text-ink-secondary">{t("start.lead")}</div>

      <div className="w-full max-w-[600px] text-left">
        {editing ? (
          <form
            data-sample-editor={editing.id}
            onSubmit={(event) => {
              event.preventDefault();
              useSample();
            }}
            className="rounded-2xl border border-hairline/60 bg-card p-4 shadow-sm"
          >
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                data-sample-back=""
                onClick={() => setEditing(null)}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[12px] text-ink-secondary hover:bg-raised hover:text-ink"
              >
                <ChevronLeft size={13} />
                {t("start.samples.back")}
              </button>
              <span className="text-[12px] text-ink-tertiary">{t("start.samples.editing")}</span>
            </div>
            <h2 className="mt-2 text-[15px] font-semibold text-ink">{t(editing.titleKey)}</h2>
            <p className="mt-1 text-[12px] leading-5 text-ink-secondary">{t(editing.descriptionKey)}</p>

            <div className="mt-3 flex flex-col gap-3">
              {editing.fields.map((field) => (
                <label key={field.id} htmlFor={`${formId}-${field.id}`} className="block">
                  <span className="mb-1 block text-[12px] font-medium text-ink-secondary">{t(field.labelKey)}</span>
                  {field.multiline ? (
                    <textarea
                      id={`${formId}-${field.id}`}
                      data-param={field.id}
                      rows={3}
                      value={values[field.id] ?? ""}
                      onChange={(event) => setValues((current) => ({ ...current, [field.id]: event.target.value }))}
                      className="block w-full resize-y rounded-lg border border-hairline/60 bg-inset px-2.5 py-2 text-[13px] leading-5 text-ink outline-none placeholder:text-ink-tertiary focus:border-accent/60"
                    />
                  ) : (
                    <input
                      id={`${formId}-${field.id}`}
                      data-param={field.id}
                      type="text"
                      value={values[field.id] ?? ""}
                      onChange={(event) => setValues((current) => ({ ...current, [field.id]: event.target.value }))}
                      className="block w-full rounded-lg border border-hairline/60 bg-inset px-2.5 py-2 text-[13px] leading-5 text-ink outline-none placeholder:text-ink-tertiary focus:border-accent/60"
                    />
                  )}
                </label>
              ))}
            </div>

            <p data-sample-preview="" className="mt-3 break-words rounded-lg bg-inset px-3 py-2 text-[12px] leading-5 text-ink-secondary">
              {t(editing.promptKey, values)}
            </p>

            <div className="mt-3 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-lg px-3 py-1.5 text-[13px] text-ink-secondary hover:bg-raised hover:text-ink"
              >
                {t("start.samples.cancel")}
              </button>
              <button
                type="submit"
                data-sample-submit=""
                disabled={!sampleComplete}
                className="rounded-lg bg-ink px-3 py-1.5 text-[13px] font-medium text-app hover:brightness-110 disabled:cursor-default disabled:opacity-40"
              >
                {t("start.samples.use")}
              </button>
            </div>
          </form>
        ) : (
          <div className="flex flex-col gap-4">
            <button
              type="button"
              data-default-task=""
              onClick={() => start({ type: DEFAULT_START_TASK.type, text: t(DEFAULT_START_TASK.promptKey) })}
              className="group flex w-full items-start gap-3 rounded-2xl border border-hairline/60 bg-card p-4 text-left shadow-sm transition hover:border-accent/60 hover:bg-raised/40"
            >
              <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent">
                <Sparkles size={17} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent">{t("start.default.badge")}</span>
                  <span className="text-[13px] font-medium text-ink">{t(DEFAULT_START_TASK.titleKey)}</span>
                </span>
                <span className="mt-1.5 block text-[15px] leading-6 text-ink">{t(DEFAULT_START_TASK.promptKey)}</span>
                <span className="mt-1.5 block text-[12px] text-ink-tertiary">{t(DEFAULT_START_TASK.hintKey)}</span>
              </span>
              <ArrowRight size={16} className="mt-1 shrink-0 text-ink-tertiary transition group-hover:translate-x-0.5 group-hover:text-accent" />
            </button>

            <section>
              <h2 className="text-[12px] font-medium text-ink-tertiary">{t("start.samples.title")}</h2>
              <div className="mt-2 grid gap-2.5 sm:grid-cols-3">
                {SAMPLE_START_TASKS.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    data-sample-task={sample.id}
                    onClick={() => openSample(sample)}
                    className="group flex w-full flex-col items-start rounded-xl border border-hairline/50 bg-card p-3 text-left transition hover:border-accent/50 hover:bg-raised/40"
                  >
                    <span className="flex w-full items-center justify-between gap-2">
                      <span className="text-[13px] font-medium text-ink">{t(sample.titleKey)}</span>
                      <PenLine size={13} className="shrink-0 text-ink-tertiary group-hover:text-accent" />
                    </span>
                    <span className="mt-1 block text-[12px] leading-5 text-ink-secondary">{t(sample.descriptionKey)}</span>
                  </button>
                ))}
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
