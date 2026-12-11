// Security: model text never turns an arbitrary local path into a browser request; transcript paths resolve through
// attachmentImageUrl.
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Download,
  Eye,
  ImageOff,
  LoaderCircle,
  Maximize2,
  RotateCcw,
} from "lucide-react";

import type { TranscriptFileAttachment, TranscriptImageAttachment } from "@/lib/composer-attachments";
import { FileTypeIcon } from "./FileTypeIcon";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { FilePreviewButton } from "./FilePreviewButton";
import { chipNameAction, SaveIconButton, useHtmlPreview } from "./HtmlFilePreview";
import { ImageLoading } from "./ImageLoading"; import { OutsideWorkspaceFile } from "./OutsideWorkspacePreview"; import { serverFetch } from "@/lib/relay-server";
import { lazyScreen } from "./lazy-screens";
import {
  canonicalDownloadFilename,
  contentDispositionFilename,
  imageGalleryLayout,
  isExternalImageSource,
  previewImage,
  previewKeyAction,
  safeDownloadFilename,
  wrappedImageIndex,
  type PreviewImage,
  type PreviewKeyAction,
} from "./attachment-preview-model";
import {
  requestMessageFile,
  saveFailureText,
  useLocalFileSave,
  type MessageAttachmentContext,
  type MessageFolderListing,
} from "./message-attachment-context";

export { OutsideWorkspaceFile };
export {
  canonicalDownloadFilename,
  contentDispositionFilename,
  imageGalleryLayout,
  isExternalImageSource,
  previewImage,
  previewKeyAction,
  safeDownloadFilename,
  wrappedImageIndex,
  type PreviewImage,
  type PreviewKeyAction,
};
export {
  requestMessageFile,
  saveFailureText,
  useLocalFileSave,
  type MessageAttachmentContext,
  type MessageFolderListing,
};

/**
 * Security: the host path never enters the browser URL; the server proves this message rendered an image at this source
 * offset.
 */
export function messageImagePreviewUrl(
  message: MessageAttachmentContext,
  sourceOffset: number,
): string {
  return `/api/threads/${encodeURIComponent(message.threadId)}/messages/${encodeURIComponent(message.messageId)}/file?preview=1&ref=${sourceOffset}`;
}

export async function messageImageOutsideWorkspace(src: string): Promise<boolean> {
  try {
    const response = await serverFetch(src, { cache: "no-store" });
    if (response.ok) {
      await response.body?.cancel();
      return false;
    }
    const body = await response.json().catch(() => null) as { code?: unknown } | null;
    return body?.code === "outside_workspace";
  } catch {
    return false;
  }
}

function folderFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 102.4) / 10} KB`;
  return `${Math.round(bytes / (1024 * 102.4)) / 10} MB`;
}

function MessageFolderFile({ folderPath, name, bytes, message }: {
  folderPath: string;
  name: string;
  bytes: number;
  message: MessageAttachmentContext;
}) {
  const save = useLocalFileSave(folderPath, name, message, name);
  return (
    <li className="flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5">
      <button
        type="button"
        onClick={() => void save.save()}
        disabled={save.state === "saving"}
        aria-label={t("attach.saveAria", { name })}
        className="inline-flex min-h-8 min-w-0 max-w-full items-center gap-1 break-all text-start text-accent underline decoration-accent/40 hover:decoration-accent disabled:cursor-wait"
      >
        {save.state === "saving" ? (
          <LoaderCircle size={12} className="shrink-0 animate-spin" aria-hidden="true" />
        ) : save.state === "saved" ? (
          <Check size={12} className="shrink-0 text-success" aria-hidden="true" />
        ) : (
          <FileTypeIcon name={name} size={12} />
        )}
        {name}
      </button>
      <span className="shrink-0 text-ink-secondary">{folderFileSize(bytes)}</span>
      {save.state === "failed" && <span role="alert" className="text-danger">{save.reason}</span>}
    </li>
  );
}

export function MessageFolderFiles({ folderPath, listing, message }: {
  folderPath: string;
  listing: MessageFolderListing;
  message: MessageAttachmentContext;
}) {
  return (
    <span dir="ltr" className="block w-full text-[12px] [unicode-bidi:isolate]">
      {listing.entries.length === 0 ? (
        <span className="text-ink-secondary">{t("attach.folderEmpty")}</span>
      ) : (
        <ul aria-label={t("attach.folderFilesAria", { name: listing.name })} className="flex flex-col gap-0.5 ps-1">
          {listing.entries.map((entry) => (
            <MessageFolderFile key={entry.name} folderPath={folderPath} name={entry.name} bytes={entry.bytes} message={message} />
          ))}
        </ul>
      )}
      {listing.truncated && <span className="text-ink-secondary">{t("attach.folderTruncated")}</span>}
    </span>
  );
}

export { AttachmentPreviewDialog } from "./AttachmentPreviewDialog";

export const LazyAttachmentPreviewDialog = lazyScreen(
  "AttachmentPreviewDialog",
  async () => (await import("./AttachmentPreviewDialog")).AttachmentPreviewDialog,
);

export function AttachmentThumbnail({
  image,
  onPreview,
  className,
  eager = false,
  explainRefusal = false,
}: {
  image: PreviewImage;
  onPreview: () => void;
  className?: string;
  eager?: boolean;
  explainRefusal?: boolean;
}) {
  // Callers key this by src: resetting in an effect races a cached image's onLoad, which can fire before the effect
  // runs.
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const [outsideWorkspace, setOutsideWorkspace] = useState(false);
  const [ratio, setRatio] = useState<number | null>(null);

  return (
    <span
      style={ratio ? { aspectRatio: String(ratio) } : undefined}
      className={cn("group/image relative block aspect-[4/3] min-w-0 overflow-hidden rounded-xl border border-hairline/40 bg-inset", className)}
    >
      {state === "loading" && <ImageLoading name={image.name} className="absolute inset-0 bg-raised/65" />}
      {state === "failed" ? (
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-3 text-center text-ink-secondary" role="alert">
          <ImageOff size={22} />
          {outsideWorkspace ? (
            <span className="max-w-full text-[12px]">{t("attach.imageOutsideWorkspace")}</span>
          ) : (
            <span className="max-w-full truncate text-[12px]">{t("attach.imageUnavailable")}</span>
          )}
          {!outsideWorkspace && <span
            role="button"
            tabIndex={0}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setState("loading");
              setAttempt((value) => value + 1);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              event.stopPropagation();
              setState("loading");
              setAttempt((value) => value + 1);
            }}
            className="flex items-center gap-1 rounded-md border border-hairline/50 bg-panel px-2 py-1 text-[11px] text-ink hover:bg-raised"
            aria-label={t("attach.retryAria", { name: image.name })}
          >
            <RotateCcw size={11} /> {t("chat.retry")}
          </span>}
        </span>
      ) : (
        <span
          role="button"
          tabIndex={state === "ready" ? 0 : -1}
          aria-disabled={state !== "ready"}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (state === "ready") onPreview();
          }}
          onKeyDown={(event) => {
            if (state === "ready" && (event.key === "Enter" || event.key === " ")) {
              event.preventDefault();
              onPreview();
            }
          }}
          className="absolute inset-0 block size-full cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 aria-disabled:cursor-default"
          aria-label={t("attach.previewImageAria", { name: image.name })}
          title={t("attach.previewAria", { name: image.name })}
        >
          <img
            key={`${image.src}:${attempt}`}
            src={image.src}
            alt={image.name}
            loading={eager ? "eager" : "lazy"}
            fetchPriority={eager ? "high" : undefined}
            onLoad={(event) => {
              const { naturalWidth, naturalHeight } = event.currentTarget;
              if (naturalWidth > 0 && naturalHeight > 0) setRatio(Math.min(Math.max(naturalWidth / naturalHeight, 0.6), 2.4));
              setState("ready");
            }}
            onError={() => {
              setState("failed");
              if (explainRefusal) void messageImageOutsideWorkspace(image.src).then(setOutsideWorkspace);
            }}
            className={cn(
              "block size-full object-cover transition duration-200 group-hover/image:scale-[1.015]",
              state === "ready" ? "opacity-100" : "opacity-0",
            )}
          />
          <span className="absolute right-2 top-2 flex size-7 items-center justify-center rounded-full bg-black/55 text-white opacity-0 backdrop-blur-sm transition-opacity group-hover/image:opacity-100 group-focus-within/image:opacity-100">
            <Maximize2 size={13} />
          </span>
        </span>
      )}
    </span>
  );
}

export function AttachedImageGallery({
  paths,
  className,
  eager = false,
}: {
  paths: Array<string | TranscriptImageAttachment>;
  className?: string;
  eager?: boolean;
}) {
  const images = useMemo(() => paths.flatMap((reference) => {
    if (typeof reference !== "string" && !reference.private) return [];
    const path = typeof reference === "string" ? reference : reference.path;
    const name = typeof reference === "string" ? undefined : reference.name;
    const image = previewImage(path, name);
    return image ? [image] : [];
  }), [paths]);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  if (images.length === 0) return null;
  return (
    <>
      <div className={cn("mb-2 grid max-w-full gap-2", imageGalleryLayout(images.length), className)}>
        {images.map((image, index) => (
          <AttachmentThumbnail key={`${image.src}:${index}`} image={image} onPreview={() => setSelectedIndex(index)} eager={eager} />
        ))}
      </div>
      {selectedIndex !== null && images[selectedIndex] && (
        <LazyAttachmentPreviewDialog
          image={images[selectedIndex]}
          images={images}
          initialIndex={selectedIndex}
          onClose={() => setSelectedIndex(null)}
        />
      )}
    </>
  );
}

export function MarkdownImagePreview({
  src,
  name,
  openUrl,
  message,
  filePath,
  sourceOffset,
}: {
  src: string;
  name: string;
  openUrl?: string;
  message?: MessageAttachmentContext;
  filePath?: string;
  sourceOffset?: number;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLSpanElement>(null);
  const threadId = message?.threadId;
  const messageId = message?.messageId;
  const localSourceOffset = typeof sourceOffset === "number" && Number.isSafeInteger(sourceOffset) && sourceOffset >= 0
    ? sourceOffset
    : null;
  const localMessageImage = Boolean(
    filePath && threadId && messageId && localSourceOffset !== null,
  );
  const localImageKey = localMessageImage ? `${threadId}\u0000${messageId}\u0000${localSourceOffset}` : null;
  const [visibleLocalImageKey, setVisibleLocalImageKey] = useState<string | null>(null);
  const external = !filePath && isExternalImageSource(src);
  const [approvedExternalSource, setApprovedExternalSource] = useState<string | null>(null);

  useEffect(() => {
    if (!localImageKey) return;
    const element = containerRef.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      setVisibleLocalImageKey(localImageKey);
      return;
    }
    setVisibleLocalImageKey(null);
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      setVisibleLocalImageKey(localImageKey);
      observer.disconnect();
    }, { rootMargin: "320px 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [localImageKey]);

  const shouldLoadLocalImage = localMessageImage && (visibleLocalImageKey === localImageKey || open);
  const externalAllowed = !external || approvedExternalSource === src;
  const visibleSource = externalAllowed
    ? localMessageImage
      ? shouldLoadLocalImage && filePath && threadId && messageId && localSourceOffset !== null
        ? messageImagePreviewUrl({ threadId, messageId }, localSourceOffset)
        : null
      : src
    : null;
  const image: PreviewImage = {
    src: visibleSource ?? "",
    name,
    openUrl,
    downloadUrl: localMessageImage ? visibleSource ?? undefined : undefined,
    downloadName: localMessageImage
      ? canonicalDownloadFilename({ fallback: name, source: filePath })
      : undefined,
  };
  return (
    <>
      <span ref={containerRef} className="my-2 block w-[min(36rem,70vw)] max-w-full">
        {external && !externalAllowed ? (
          <span className="flex aspect-[4/3] max-h-96 flex-col items-center justify-center gap-2 rounded-xl border border-hairline/40 bg-inset px-4 text-center text-[12px] text-ink-secondary">
            <ImageOff size={20} />
            <span>{t("attach.externalHidden")}</span>
            <button type="button" className="rounded-md border border-hairline/50 bg-panel px-2.5 py-1 text-ink hover:bg-raised" onClick={(event) => { event.preventDefault(); event.stopPropagation(); setApprovedExternalSource(src); }}>{t("attach.loadImage")}</button>
          </span>
        ) : filePath && (!threadId || !messageId || localSourceOffset === null) ? (
          <span className="flex aspect-[4/3] max-h-96 items-center justify-center gap-2 rounded-xl border border-hairline/40 bg-inset text-[12px] text-ink-secondary" role="alert">
            <ImageOff size={17} /> {t("attach.oldImage")}
          </span>
        ) : visibleSource ? (
          <AttachmentThumbnail key={image.src} image={image} onPreview={() => setOpen(true)} className="max-h-96" eager explainRefusal={localMessageImage} />
        ) : (
          <ImageLoading name={name} className="aspect-[4/3] max-h-96 rounded-xl border border-hairline/40 bg-inset" />
        )}
        {openUrl && (
          <a href={openUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex text-[11px] text-accent hover:underline">
            {t("attach.openOriginal")}
          </a>
        )}
      </span>
      {open && visibleSource && <LazyAttachmentPreviewDialog image={image} onClose={() => setOpen(false)} />}
    </>
  );
}

export function AttachedFileChip({ file, message, linked = false, compact = false, className, note }: {
  file: TranscriptFileAttachment & { shownPath?: string };
  message?: MessageAttachmentContext;
  linked?: boolean;
  compact?: boolean;
  className?: string; note?: string; // note: a quiet word after the name, such as the conversation it came from
}) {
  const save = useLocalFileSave(file.path, file.name, message);
  const preview = useHtmlPreview(file.path, file.name, message, file.shownPath);
  const failed = save.state === "failed";
  if (compact) return <CompactFileChip file={file} message={message} linked={linked} save={save} preview={preview} className={className} />;
  if (!message || (!file.private && !linked)) {
    return (
      <div title={t("attach.legacyFile", { name: file.name })} className={cn("flex max-w-[280px] items-center gap-2 overflow-hidden rounded-lg border border-hairline/40 bg-inset/70 px-2.5 py-2 text-[12px] text-ink-secondary", className)}>
        <FileTypeIcon name={file.name} size={14} />
        <span className="min-w-0 flex-1 truncate text-ink">{file.name}</span>
        <span className="text-[11px]">{t("attach.unavailable")}</span>
      </div>
    );
  }
  return (
    <div
      title={save.state === "saved" && save.savedTo ? t("attach.savedTo", { path: save.savedTo }) : file.name}
      className={cn("max-w-full sm:max-w-[280px] overflow-hidden rounded-lg border border-hairline/40 bg-inset/70 text-[12px] text-ink-secondary", className)}
    >
      <div className="flex items-center pe-1">
        <button
          type="button"
          {...chipNameAction(preview, save, file.name, save.retryable)}
          className="flex min-h-10 min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-left transition-colors hover:bg-raised/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 disabled:cursor-wait disabled:hover:bg-transparent"
        >
          <FileTypeIcon name={file.name} size={14} />
          <span className="min-w-0 flex-1 truncate text-ink">{file.name}</span>{note && <span className="min-w-0 max-w-[45%] shrink truncate text-[11px] text-ink-tertiary">{note}</span>}
          {preview.opens ? <Eye size={13} className="shrink-0" /> : save.state === "saving" ? (
            <LoaderCircle size={13} className="shrink-0 animate-spin" />
          ) : save.state === "saved" ? (
            <Check size={13} className="shrink-0 text-success" />
          ) : failed ? (
            save.retryable && <RotateCcw size={13} className="shrink-0 text-danger" />
          ) : (
            <Download size={13} className="shrink-0" />
          )}
        </button>
        {preview.opens ? <SaveIconButton name={file.name} save={save} retryable={save.retryable} /> : <FilePreviewButton path={file.path} shownPath={file.shownPath} name={file.name} message={message} />}
        {preview.dialog}
      </div>
      {save.state !== "idle" && (
        <div
          role={failed ? "alert" : "status"}
          className={cn(
            "border-t border-hairline/30 px-2.5 py-1.5 text-[11px]",
            failed ? "text-danger" : save.state === "saved" ? "text-success" : "text-ink-secondary",
          )}
        >
          {save.state === "saving"
            ? t("attach.downloading")
            : save.state === "saved"
              ? t("attach.downloaded")
              : saveFailureText(save)}
          {failed && save.outsideWorkspace && (
            <div className="mt-1 flex flex-wrap items-center gap-x-1.5">
              <OutsideWorkspaceFile
                filePath={file.shownPath ?? file.path}
                onOpenOutside={save.canOpenOutside ? () => void save.save({ allowOutsideWorkspace: true }) : undefined}
                openOutsideLabel={t("attach.saveOutsideFile")}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const FILE_CHIP = "inline-flex h-7 max-w-full sm:max-w-[16rem] items-center rounded-full bg-ink/[0.06] text-[13px] leading-none text-ink-secondary";

function CompactFileChip({ file, message, linked, save, preview, className }: {
  file: TranscriptFileAttachment & { shownPath?: string };
  message?: MessageAttachmentContext;
  linked: boolean;
  save: ReturnType<typeof useLocalFileSave>;
  preview: ReturnType<typeof useHtmlPreview>;
  className?: string;
}) {
  const failed = save.state === "failed";
  const name = <span dir="auto" className="min-w-0 truncate text-ink [unicode-bidi:isolate]">{file.name}</span>;
  if (!message || (!file.private && !linked)) {
    return (
      <span title={t("attach.legacyFile", { name: file.name })} className={cn(FILE_CHIP, "gap-1.5 px-2.5", className)}>
        <FileTypeIcon name={file.name} size={14} />
        {name}
        <span className="shrink-0 text-[12px]">{t("attach.unavailable")}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex max-w-full flex-col items-start gap-1">
      <span
        title={save.state === "saved" && save.savedTo ? t("attach.savedTo", { path: save.savedTo }) : file.name}
        className={cn(FILE_CHIP, "file-chip pe-0.5", className)}
      >
        <button
          type="button"
          {...chipNameAction(preview, save, file.name, save.retryable)}
          className="inline-flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-full ps-2.5 pe-2 transition-colors hover:bg-ink/[0.06] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-wait"
        >
          <FileTypeIcon name={file.name} size={14} />
          {name}
          {preview.opens ? <Eye size={13} className="shrink-0" aria-hidden="true" /> : save.state === "saving" ? (
            <LoaderCircle size={13} className="shrink-0 animate-spin" aria-hidden="true" />
          ) : save.state === "saved" ? (
            <Check size={13} className="shrink-0 text-success" aria-hidden="true" />
          ) : failed ? (
            save.retryable && <RotateCcw size={13} className="shrink-0 text-danger" aria-hidden="true" />
          ) : (
            <Download size={13} className="shrink-0" aria-hidden="true" />
          )}
        </button>
        {preview.opens ? <SaveIconButton name={file.name} save={save} retryable={save.retryable} /> : <FilePreviewButton path={file.path} shownPath={file.shownPath} name={file.name} message={message} />}
        {preview.dialog}
      </span>
      {save.state !== "idle" && save.state !== "saved" && (
        <span role={failed ? "alert" : "status"} className={cn("px-2.5 text-[12px]", failed ? "text-danger" : "text-ink-secondary")}>
          {save.state === "saving" ? t("attach.downloading") : saveFailureText(save)}
          {failed && save.outsideWorkspace && (
            <span className="ms-1.5 inline-flex flex-wrap items-center gap-x-1.5">
              <OutsideWorkspaceFile
                filePath={file.shownPath ?? file.path}
                onOpenOutside={save.canOpenOutside ? () => void save.save({ allowOutsideWorkspace: true }) : undefined}
                openOutsideLabel={t("attach.saveOutsideFile")}
              />
            </span>
          )}
        </span>
      )}
      {save.state === "saved" && <span role="status" className="sr-only">{t("attach.downloaded")}</span>}
    </span>
  );
}

/** Security: transcript paths stay inert until the person asks the desktop shell to validate and save a copy. */
export function AttachedFileChips({ files, className, message }: { files: TranscriptFileAttachment[]; className?: string; message?: MessageAttachmentContext }) {
  if (files.length === 0) return null;
  return (
    <div className={cn("mb-2 flex max-w-full flex-wrap justify-end gap-1.5", className)}>
      {files.map((file, index) => (
        <AttachedFileChip key={`${file.path}:${index}`} file={file} message={message} />
      ))}
    </div>
  );
}
