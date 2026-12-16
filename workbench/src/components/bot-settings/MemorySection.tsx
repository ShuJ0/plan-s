import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Pencil, RefreshCw, RotateCcw, Search, Trash2, Upload, X } from "lucide-react";

import { cn } from "@/lib/cn";
import {
  createMemoryDocument,
  deleteMemoryDocument,
  deleteMemoryItem,
  editMemoryItem,
  exportMemoryArchive,
  fetchAboutMe,
  fetchLearnedFacts,
  fetchMemoryDocument,
  fetchMemoryDocuments,
  fetchMemoryItems,
  fetchMemoryOverview,
  importMemoryArchive,
  refreshCoreMemory,
  removeLearnedFact,
  saveAboutMe,
  saveMemoryDocument,
  updateMemoryItem,
  type CorePage,
  type LearnedFact,
  type MemoryDocument,
  type MemoryItem,
  type MemoryOverview,
} from "@/lib/memory";
import { localizedRelativeTime } from "@/lib/relative-time";
import { activeLocale, t } from "@/lib/i18n";
import { useAdvancedMode } from "@/lib/interface-mode";
import { type Bot } from "@/state/store";
import { Select } from "../Select";
import { Switch } from "../SettingsPrimitives";
import { inputCls } from "./field";
import { useStoreDispatch } from "@/state/store-select";

const buttonCls = "rounded-lg bg-control px-3 py-1.5 text-[13px] text-ink hover:bg-raised-hover disabled:opacity-50";
const quietButtonCls = "rounded-md px-2 py-1 text-[12px] text-ink-secondary hover:bg-control hover:text-ink disabled:opacity-50";
const dangerButtonCls = "rounded-md px-2 py-1 text-[12px] text-ink-secondary hover:bg-control hover:text-danger disabled:opacity-50";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function itemStateLabel(state: MemoryItem["state"]): string {
  return state === "invalidated" ? t("memory.admin.stateInvalidated") : t("memory.admin.stateActive");
}

function dateLabel(value?: string): string {
  if (!value) return "";
  const at = Date.parse(value);
  return Number.isFinite(at) ? localizedRelativeTime(at, activeLocale()) : value;
}

export function MemorySection({ bot, active = true, onToggle, mine = false, embedded = false }: {
  bot: Bot;
  active?: boolean;
  onToggle?: (enabled: boolean) => void;
  mine?: boolean;
  embedded?: boolean;
}) {
  const advanced = useAdvancedMode();
  const dispatch = useStoreDispatch();
  const [overview, setOverview] = useState<MemoryOverview | null>(null);
  const [items, setItems] = useState<MemoryItem[] | null>(null);
  const [documents, setDocuments] = useState<MemoryDocument[] | null>(null);
  const [filter, setFilter] = useState("");
  const [stateFilter, setStateFilter] = useState<"" | "valid" | "invalidated">("");
  const [docFilter, setDocFilter] = useState("");
  const [aboutDraft, setAboutDraft] = useState("");
  const [savedAbout, setSavedAbout] = useState("");
  const [learned, setLearned] = useState<LearnedFact[]>([]);
  const [editing, setEditing] = useState<{ kind: "item" | "document"; id: string; text: string } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (!active) return;
    setLoading(true);
    setLoadError(null);
    setError(null);
    try {
      const nextOverview = await fetchMemoryOverview(bot.id, mine);
      setOverview(nextOverview);
      if (nextOverview.health?.ok) {
        const [nextItems, nextDocuments] = await Promise.all([
          fetchMemoryItems(bot.id, { q: filter, ...(stateFilter ? { state: stateFilter } : {}), limit: 200 }, mine),
          fetchMemoryDocuments(bot.id, { q: docFilter, limit: 200 }, mine),
        ]);
        setItems(nextItems.items);
        setDocuments(nextDocuments.items);
      } else {
        setItems([]);
        setDocuments([]);
      }
    } catch (e) {
      setLoadError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, [active, bot.id, mine, filter, stateFilter, docFilter]);

  const loadAbout = useCallback(async () => {
    if (!active) return;
    try {
      const [text, facts] = await Promise.all([fetchAboutMe(), fetchLearnedFacts()]);
      setAboutDraft(text);
      setSavedAbout(text);
      setLearned(facts);
    } catch {
      // About me is optional in the bot settings card; the overview error still shows if the server is down.
    }
  }, [active]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void loadAbout(); }, [loadAbout, bot.id]);

  const act = async (key: string, task: () => Promise<void>, success?: string) => {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      await task();
      if (success) setNotice(success);
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const refreshCore = () => act("core", async () => {
    const corePage = await refreshCoreMemory(bot.id, mine);
    setOverview((current) => current ? { ...current, corePage } : current);
  }, t("memory.admin.coreRefreshed"));

  const toggleState = (item: MemoryItem) => act(`state:${item.id}`, async () => {
    await updateMemoryItem(bot.id, item.id, item.state === "invalidated" ? "valid" : "invalidated", mine);
  }, item.state === "invalidated" ? t("memory.admin.restoredNotice") : t("memory.admin.invalidatedNotice"));

  const removeItem = (item: MemoryItem) => {
    if (!window.confirm(t("memory.admin.confirmDeleteFact"))) return;
    void act(`delete:${item.id}`, async () => { await deleteMemoryItem(bot.id, item.id, mine); }, t("memory.admin.deletedNotice"));
  };

  const openDocument = async (doc: MemoryDocument) => {
    setError(null);
    try {
      const full = await fetchMemoryDocument(bot.id, doc.id, mine);
      setEditing({ kind: "document", id: doc.id, text: full.text ?? doc.text ?? "" });
    } catch (e) {
      setError(errorText(e));
    }
  };

  const saveEdit = async () => {
    if (!editing) return;
    setSavingEdit(true);
    setError(null);
    setNotice(null);
    try {
      if (editing.kind === "item") await editMemoryItem(bot.id, editing.id, editing.text, mine);
      else await saveMemoryDocument(bot.id, editing.id, editing.text, mine);
      setEditing(null);
      setNotice(t("memory.common.saved"));
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSavingEdit(false);
    }
  };

  const removeDocument = (doc: MemoryDocument) => {
    if (!window.confirm(t("memory.admin.confirmDeleteDocument", { name: doc.id }))) return;
    void act(`docdel:${doc.id}`, async () => { await deleteMemoryDocument(bot.id, doc.id, mine); }, t("memory.admin.deletedNotice"));
  };

  const newDocument = () => {
    const id = `note-${Date.now()}`;
    setEditing({ kind: "document", id, text: "" });
    setNotice(t("memory.admin.newDocumentHint"));
  };

  const saveAbout = async () => {
    setBusy("about");
    setError(null);
    setNotice(null);
    try {
      const stored = await saveAboutMe(aboutDraft);
      setAboutDraft(stored);
      setSavedAbout(stored);
      setNotice(t("memory.common.saved"));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const removeLearned = async (id: string) => {
    setBusy(`learned:${id}`);
    setError(null);
    try {
      const result = await removeLearnedFact(id);
      setLearned(result.learned);
      setAboutDraft(result.aboutMe);
      setSavedAbout(result.aboutMe);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const exportArchive = () => act("export", async () => {
    const blob = await exportMemoryArchive(bot.id, mine);
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${overview?.bank ?? `memory-${bot.id}`}.zip`;
    anchor.click();
    URL.revokeObjectURL(url);
  }, t("memory.admin.exported"));

  const importArchive = (file: File) => {
    void act("import", async () => {
      await importMemoryArchive(bot.id, file, mine);
    }, t("memory.admin.imported"));
  };

  const core: CorePage | null = overview?.corePage ?? null;
  const memoryOn = bot.memoryEnabled !== false;
  const health = overview?.health;
  const status = overview?.status;
  const unavailable = loadError !== null || (health ? !health.ok : false);
  const healthState = unavailable ? "down" : health?.ok ? "ok" : overview ? "down" : "loading";

  return (
    <div data-panel-memory={embedded ? "" : undefined} className={cn("flex flex-col gap-4", embedded ? "px-1 pt-2" : "")}>
      <div className="rounded-xl bg-card p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[15px] font-medium text-ink">{t("memory.title")}</div>
          <div className="flex items-center gap-2">
            {unavailable && (
              <button
                type="button"
                data-memory-action="refresh-memory"
                className={cn(quietButtonCls, "inline-flex items-center gap-1")}
                disabled={loading}
                onClick={() => { void load(); void loadAbout(); }}
              >
                <RefreshCw size={13} />
                {loading ? t("memory.loading") : t("memory.admin.refreshStatus")}
              </button>
            )}
            <span
              data-memory-health={healthState}
              className={cn("rounded-full px-2 py-0.5 text-[12px]", healthState === "ok" ? "bg-success/10 text-success" : "bg-warning/10 text-warning")}
            >
              {healthState === "ok" ? t("memory.admin.healthOk") : healthState === "down" ? t("memory.admin.healthDown") : t("common.checking")}
            </span>
          </div>
        </div>
        {onToggle && (
          <>
            <label className="mt-3 flex items-center gap-2 text-[13px] text-ink">
              <input type="checkbox" checked={memoryOn} disabled={bot.busy} onChange={(event) => onToggle(event.target.checked)} />
              {t("memory.enable")}
            </label>
            <p className="mt-1 text-[13px] text-ink-secondary">
              {t("memory.enableHelp")}
              {bot.busy ? ` ${t("memory.busyHelp")}` : ""}
            </p>
          </>
        )}
        {unavailable && (
          <div data-memory-unavailable="" role="alert" className="mt-2 rounded-lg bg-warning/10 px-3 py-2 text-[13px] leading-relaxed text-warning">
            <div>{t("memory.admin.unavailable")}</div>
            <p className="mt-0.5 text-[12px] text-ink-secondary">{t("memory.admin.unavailableHint")}</p>
          </div>
        )}
        {!overview && !loadError && !error && <p className="mt-2 text-[13px] text-ink-secondary">{t("common.checking")}</p>}
        {overview && (
          <div data-memory-status="" className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-[12px] text-ink-secondary sm:grid-cols-3">
            <span>{t("memory.admin.bank", { bank: overview.bank })}</span>
            <span>{t("memory.admin.counts", { memories: overview.counts.memories, documents: overview.counts.documents })}</span>
            <span>{t("memory.admin.invalidatedCount", { count: overview.counts.invalidated })}</span>
            <span>{t("memory.admin.httpCalls", { count: status?.metrics.httpCalls ?? 0 })}</span>
            <span>{t("memory.admin.errors", { count: status?.metrics.errors ?? 0 })}</span>
            <span>{t("memory.admin.suppressed", { count: status?.suppressedTerms ?? 0 })}</span>
            <span>{t("memory.admin.expiry", { count: status?.expiryEntries ?? 0 })}</span>
            <span>{t("memory.admin.chatLedger", { count: status?.chatLedgerEntries ?? 0 })}</span>
          </div>
        )}
        {advanced && onToggle && (
          <label className="mt-3 flex items-start justify-between gap-3 border-t border-hairline/40 pt-3">
            <span className="min-w-0">
              <span className="block text-[13px] font-medium text-ink">{t("memory.learnAboutMe.title")}</span>
              <span className="mt-0.5 block text-[13px] leading-relaxed text-ink-secondary">{t("memory.learnAboutMe.subtitle")}</span>
            </span>
            <Switch
              checked={bot.memoryLearnAboutMe !== false}
              aria-label={t("memory.learnAboutMe.title")}
              onClick={() => dispatch({ type: "updateBot", botId: bot.id, patch: { memoryLearnAboutMe: bot.memoryLearnAboutMe === false } })}
            />
          </label>
        )}
      </div>

      {error && <div role="alert" className="text-[13px] text-danger">{error}</div>}
      {notice && <div role="status" className="text-[13px] text-ink-secondary">{notice}</div>}

      <div data-memory-core="" className="rounded-xl bg-card p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[15px] font-medium text-ink">{t("memory.admin.coreTitle")}</div>
          <button type="button" data-memory-action="refresh-core" className={cn(buttonCls, "inline-flex items-center gap-1.5")} disabled={busy === "core"} onClick={() => void refreshCore()}>
            <RefreshCw size={14} />
            {busy === "core" ? t("memory.admin.refreshing") : t("memory.admin.refreshCore")}
          </button>
        </div>
        <p className="mt-1 text-[12px] text-ink-secondary">{t("memory.admin.coreHint")}</p>
        {unavailable ? (
          <p data-memory-core-unavailable="" className="mt-2 text-[13px] text-ink-secondary">{t("memory.admin.unavailable")}</p>
        ) : core?.body ? (
          <pre data-memory-core-body="" className="mt-2 max-h-[240px] overflow-auto whitespace-pre-wrap rounded-lg border border-hairline/40 bg-inset p-3 font-mono text-[12px] leading-relaxed text-ink">{core.body}</pre>
        ) : (
          <p className="mt-2 text-[13px] text-ink-secondary">{t("memory.admin.coreEmpty")}</p>
        )}
      </div>

      <div className="rounded-xl bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[15px] font-medium text-ink">{t("memory.admin.factsTitle")}</div>
          <div className="flex items-center gap-2">
            <button type="button" data-memory-action="export" className={cn(buttonCls, "inline-flex items-center gap-1.5")} disabled={busy === "export"} onClick={() => void exportArchive()}>
              <Download size={14} />{t("memory.admin.export")}
            </button>
            <button type="button" data-memory-action="import" className={cn(buttonCls, "inline-flex items-center gap-1.5")} disabled={busy === "import"} onClick={() => fileInput.current?.click()}>
              <Upload size={14} />{t("memory.admin.import")}
            </button>
            <input
              ref={fileInput}
              type="file"
              accept=".zip,application/zip"
              className="hidden"
              aria-label={t("memory.admin.import")}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) importArchive(file);
                event.target.value = "";
              }}
            />
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[180px] flex-1">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-2.5 text-ink-secondary" />
            <input
              className={cn(inputCls, "py-1.5 pl-8 text-[13px]")}
              value={filter}
              placeholder={t("memory.admin.searchFacts")}
              aria-label={t("memory.admin.searchFacts")}
              onChange={(event) => setFilter(event.target.value)}
            />
          </div>
          <Select size="sm" className="w-auto" aria-label={t("memory.admin.stateFilter")} value={stateFilter} onChange={(event) => setStateFilter(event.target.value as "" | "valid" | "invalidated")}>
            <option value="">{t("memory.admin.allStates")}</option>
            <option value="valid">{t("memory.admin.stateActive")}</option>
            <option value="invalidated">{t("memory.admin.stateInvalidated")}</option>
          </Select>
        </div>
        <div data-memory-facts="" className="mt-3 flex flex-col gap-2">
          {unavailable ? <div className="text-[13px] text-ink-secondary">{t("memory.admin.unavailable")}</div>
            : items === null ? <div className="text-[13px] text-ink-secondary">{t("memory.loading")}</div>
            : items.length === 0 ? <div className="text-[13px] text-ink-secondary">{filter ? t("memory.admin.noMatches") : t("memory.noneYet")}</div>
              : items.map((item) => (
                <div key={item.id} data-memory-item={item.id} className="rounded-lg border border-hairline/40 px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-secondary">
                    <span className="rounded bg-inset px-1.5 py-0.5 text-ink">{item.type ?? "fact"}</span>
                    <span className={item.state === "invalidated" ? "text-warning" : "text-success"}>{itemStateLabel(item.state)}</span>
                    {item.mentionedAt && <span>{dateLabel(item.mentionedAt)}</span>}
                    {item.tags.length > 0 && <span className="font-mono">{item.tags.join(" ")}</span>}
                  </div>
                  {editing?.kind === "item" && editing.id === item.id ? (
                    <div className="mt-2">
                      <textarea
                        className={cn(inputCls, "min-h-[80px] resize-y text-[13px]")}
                        aria-label={t("memory.admin.editFact")}
                        value={editing.text}
                        onChange={(event) => setEditing({ ...editing, text: event.target.value })}
                      />
                      <div className="mt-1 flex gap-2">
                        <button type="button" data-memory-action="save-edit" className={buttonCls} disabled={savingEdit || !editing.text.trim()} onClick={() => void saveEdit()}>{t("memory.save")}</button>
                        <button type="button" className={quietButtonCls} disabled={savingEdit} onClick={() => setEditing(null)}>{t("common.cancel")}</button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-1 flex items-start justify-between gap-2">
                      <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-ink">{item.text}</p>
                      <div className="flex shrink-0 items-center gap-1">
                        <button type="button" aria-label={t("memory.admin.editFact")} className={quietButtonCls} onClick={() => setEditing({ kind: "item", id: item.id, text: item.text })}>
                          <Pencil size={13} />
                        </button>
                        <button type="button" data-memory-action="toggle-state" className={quietButtonCls} disabled={busy === `state:${item.id}`} onClick={() => void toggleState(item)}>
                          {item.state === "invalidated" ? <RotateCcw size={13} /> : null}{item.state === "invalidated" ? t("memory.admin.restore") : t("memory.admin.invalidate")}
                        </button>
                        <button type="button" aria-label={t("memory.admin.deleteFact")} className={dangerButtonCls} disabled={busy === `delete:${item.id}`} onClick={() => removeItem(item)}>
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
        </div>
      </div>

      <div data-memory-docs="" className="rounded-xl bg-card p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[15px] font-medium text-ink">{t("memory.admin.documentsTitle")}</div>
          <button type="button" data-memory-action="new-document" className={buttonCls} onClick={newDocument}>{t("memory.admin.newDocument")}</button>
        </div>
        <div className="relative mt-3">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-2.5 text-ink-secondary" />
          <input
            className={cn(inputCls, "py-1.5 pl-8 text-[13px]")}
            value={docFilter}
            placeholder={t("memory.admin.searchDocuments")}
            aria-label={t("memory.admin.searchDocuments")}
            onChange={(event) => setDocFilter(event.target.value)}
          />
        </div>
        {editing?.kind === "document" && (
          <div className="mt-3 rounded-lg border border-hairline/40 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-mono text-[12px] text-ink-secondary">{editing.id}</span>
              <button type="button" className={quietButtonCls} onClick={() => setEditing(null)}><X size={13} /></button>
            </div>
            <textarea
              className={cn(inputCls, "mt-2 min-h-[140px] resize-y font-mono text-[13px]")}
              aria-label={t("memory.admin.editDocument")}
              value={editing.text}
              onChange={(event) => setEditing({ ...editing, text: event.target.value })}
            />
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                data-memory-action="save-document"
                className={buttonCls}
                disabled={savingEdit || !editing.text.trim()}
                onClick={() => void (async () => {
                  setSavingEdit(true);
                  setError(null);
                  try {
                    // New documents are created by the same save action; existing documents replace their text.
                    const existing = documents?.some((doc) => doc.id === editing.id);
                    if (existing) await saveMemoryDocument(bot.id, editing.id, editing.text, mine);
                    else await createMemoryDocument(bot.id, editing.id, editing.text, mine);
                    setEditing(null);
                    setNotice(t("memory.common.saved"));
                    await load();
                  } catch (e) {
                    setError(errorText(e));
                  } finally {
                    setSavingEdit(false);
                  }
                })()}
              >
                {t("memory.save")}
              </button>
              <button type="button" className={quietButtonCls} disabled={savingEdit} onClick={() => setEditing(null)}>{t("common.cancel")}</button>
            </div>
          </div>
        )}
        <div className="mt-3 flex flex-col gap-2">
          {unavailable ? <div className="text-[13px] text-ink-secondary">{t("memory.admin.unavailable")}</div>
            : documents === null ? <div className="text-[13px] text-ink-secondary">{t("memory.loading")}</div>
            : documents.length === 0 ? <div className="text-[13px] text-ink-secondary">{docFilter ? t("memory.admin.noMatches") : t("memory.noneYet")}</div>
              : documents.map((doc) => (
                <div key={doc.id} data-memory-doc={doc.id} className="flex items-center gap-2 rounded-lg border border-hairline/40 px-3 py-2">
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => void openDocument(doc)}>
                    <div className="truncate font-mono text-[13px] text-ink">{doc.id}</div>
                    <div className="mt-0.5 truncate text-[12px] text-ink-secondary">
                      {doc.tags.length > 0 && <span className="font-mono">{doc.tags.join(" ")}</span>}
                      {" · "}{t("memory.admin.factCount", { count: doc.memoryCount })}
                      {doc.updatedAt ? ` · ${dateLabel(doc.updatedAt)}` : ""}
                    </div>
                  </button>
                  <button type="button" aria-label={t("memory.admin.deleteDocument", { name: doc.id })} className={dangerButtonCls} disabled={busy === `docdel:${doc.id}`} onClick={() => removeDocument(doc)}>
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
        </div>
      </div>

      <div data-memory-about="" className="rounded-xl bg-card p-4">
        <div className="text-[15px] font-medium text-ink">{t("memory.admin.aboutTitle")}</div>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-secondary">{t("memory.admin.aboutHint")}</p>
        <textarea
          className={cn(inputCls, "mt-2 min-h-[110px] resize-y text-[13px] leading-relaxed")}
          aria-label={t("settings.profile.aboutMe")}
          value={aboutDraft}
          onChange={(event) => setAboutDraft(event.target.value)}
        />
        <div className="mt-2 flex items-center gap-3">
          <button type="button" data-memory-action="save-about" className={buttonCls} disabled={busy === "about" || aboutDraft === savedAbout} onClick={() => void saveAbout()}>
            {busy === "about" ? t("memory.saving") : t("memory.save")}
          </button>
        </div>
        {learned.length > 0 && (
          <div className="mt-4 rounded-lg border border-hairline/40 bg-inset p-3">
            <div className="text-[13px] font-medium text-ink">{t("settings.profile.learned.title")}</div>
            <p className="mt-0.5 text-[12px] text-ink-secondary">{t("settings.profile.learned.hint")}</p>
            <ul className="mt-2 flex flex-col gap-2">
              {learned.map((fact) => (
                <li key={fact.id} data-memory-learned={fact.id} className="flex flex-wrap items-center gap-2 text-[13px] text-ink">
                  <span className="min-w-0 flex-1">
                    {fact.text}{" "}
                    <span className="text-[12px] text-ink-secondary">{t("settings.profile.learned.from", { name: fact.botName })}</span>
                  </span>
                  <button type="button" disabled={busy === `learned:${fact.id}`} onClick={() => void removeLearned(fact.id)} className={quietButtonCls}>
                    {t("settings.profile.learned.remove")}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {loading && <div className="text-[12px] text-ink-secondary">{t("memory.loading")}</div>}
    </div>
  );
}
