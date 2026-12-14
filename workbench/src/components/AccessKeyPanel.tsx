import { useState, type FormEvent } from "react";
import { KeyRound, LoaderCircle, X } from "lucide-react";
import { api, type InstanceInfo } from "@/state/store";
import { useStoreDispatch } from "@/state/store-select";
import { t } from "@/lib/i18n";

/** DeepSeek's OpenAI-compatible endpoint: the first preset on the direct access-key path. */
export const DEEPSEEK_ACCESS_KEY = {
  name: "DeepSeek",
  url: "https://api.deepseek.com/v1",
  href: "https://platform.deepseek.com/api_keys",
} as const;

type KeyCheck = { ok?: boolean; check?: string; models?: unknown; reason?: string };

function errorFor(reason: string | undefined): string {
  if (reason === "rejected") return t("configureAi.accessKey.rejected");
  if (reason === "unreachable") return t("configureAi.accessKey.unreachable");
  return t("configureAi.accessKey.noModels");
}

/** The direct bring-your-own-access-key path: test the key and read its models first, then add the OpenAI-compatible
 * endpoint with those models so its one test message never runs on a placeholder model. */
export function AccessKeyPanel({ onBack, onAdded }: { onBack?: () => void; onAdded?: (instanceId: string) => void }) {
  const dispatch = useStoreDispatch();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const value = key.trim();
    if (!value || busy) return;
    setBusy(true);
    setError(null);
    try {
      const checked = await api("/api/keys/test", {
        method: "POST",
        body: JSON.stringify({ provider: "openaiCompat", key: value, url: DEEPSEEK_ACCESS_KEY.url }),
        timeoutMs: 20_000,
      }) as KeyCheck;
      if (!checked?.ok) {
        setError(errorFor(checked?.reason));
        return;
      }
      const models = Array.isArray(checked.models)
        ? checked.models.filter((model): model is string => typeof model === "string" && model.trim() !== "").slice(0, 64)
        : [];
      if (!models.length) {
        setError(t("configureAi.accessKey.noModels"));
        return;
      }
      const added = await api("/api/instances/openai-compat", {
        method: "POST",
        body: JSON.stringify({ displayName: DEEPSEEK_ACCESS_KEY.name, url: DEEPSEEK_ACCESS_KEY.url, key: value, models }),
      }) as { instanceId?: string; instances?: InstanceInfo[] };
      if (Array.isArray(added?.instances)) dispatch({ type: "instances", instances: added.instances });
      setKey("");
      onAdded?.(added?.instanceId ?? "");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("configureAi.accessKey.saveFailed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form data-access-key-panel="" onSubmit={(event) => void submit(event)} className="flex flex-col gap-2">
      <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
        <KeyRound size={15} aria-hidden="true" className="shrink-0 text-ink-secondary" />
        {t("configureAi.accessKey.deepseek")}
      </div>
      <p className="text-[12px] leading-4 text-ink-secondary">{t("configureAi.accessKey.intro")}</p>
      <label className="flex flex-col gap-1 text-[12px] leading-4 text-ink-secondary">
        {t("configureAi.accessKey.label")}
        <input
          type="password"
          value={key}
          onChange={(event) => setKey(event.target.value)}
          placeholder={t("configureAi.accessKey.placeholder")}
          aria-label={t("configureAi.accessKey.label")}
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
          className="h-9 w-full rounded-lg border border-hairline/50 bg-app px-3 text-[13px] text-ink placeholder:text-ink-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
        />
      </label>
      <a href={DEEPSEEK_ACCESS_KEY.href} target="_blank" rel="noopener noreferrer" className="self-start text-[12px] leading-4 text-accent-text hover:underline">
        {t("configureAi.accessKey.getKey")}
      </a>
      {error && <p role="alert" data-access-key-error="" className="text-[12px] leading-4 text-danger">{error}</p>}
      <div className="mt-1 flex items-center justify-end gap-2">
        {onBack && (
          <button type="button" onClick={onBack} disabled={busy} className="ui-button rounded-lg px-3 py-1.5 text-[13px] text-ink disabled:opacity-50">
            {t("configureAi.accessKey.back")}
          </button>
        )}
        <button
          type="submit"
          data-access-key-connect=""
          disabled={busy || !key.trim()}
          className="ui-button flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-[13px] font-medium text-white disabled:opacity-50"
        >
          {busy && <LoaderCircle size={13} aria-hidden="true" className="animate-spin" />}
          {t(busy ? "configureAi.accessKey.connecting" : "configureAi.accessKey.connect")}
        </button>
      </div>
    </form>
  );
}

/** The same panel over the first screen, where there is no outer settings modal. */
export function AccessKeyDialog({ onClose, onAdded }: { onClose: () => void; onAdded?: (instanceId: string) => void }) {
  return (
    <div
      className="ui-scrim fixed inset-0 z-[70] flex items-center justify-center p-4"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="access-key-title"
        data-access-key-dialog=""
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }}
        className="ui-modal animate-pop-in flex max-h-[min(640px,calc(100vh-32px))] w-[440px] max-w-full flex-col overflow-hidden text-left"
      >
        <div className="flex h-[52px] shrink-0 items-center justify-between pl-4 pr-3">
          <h2 id="access-key-title" className="text-[14px] font-semibold leading-[22px] text-ink">{t("configureAi.accessKey.title")}</h2>
          <button type="button" autoFocus onClick={onClose} aria-label={t("common.close")} title={t("common.close")}
            className="flex size-7 items-center justify-center rounded-full text-ink-secondary transition-colors hover:bg-ink/[0.06] hover:text-ink">
            <X size={16} />
          </button>
        </div>
        <div className="ui-modal-divider shrink-0" />
        <div className="min-h-0 overflow-y-auto p-4 [scrollbar-width:thin]">
          <AccessKeyPanel onBack={onClose} onAdded={(instanceId) => { onAdded?.(instanceId); onClose(); }} />
        </div>
      </div>
    </div>
  );
}
