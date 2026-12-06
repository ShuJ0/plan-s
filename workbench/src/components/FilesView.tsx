import { FolderOpen } from "lucide-react";
import { t } from "@/lib/i18n";
import { useStoreDispatch } from "@/state/store-select";
import { useCaptionChrome } from "./DesktopCapabilities";

/** Cloud Files was the Cloud's (electron/cloud-sync.mjs): with it gone the page keeps its shell and says where the
 * setting would be. */
export function FilesView() {
  const { dragProps } = useCaptionChrome();
  const dispatch = useStoreDispatch();
  return <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-app text-ink">
    <header {...dragProps} className="flex shrink-0 items-center gap-2.5 border-b border-hairline/40 px-6 py-4 max-md:pl-12">
      <FolderOpen size={18} className="text-ink-secondary" />
      <h1 className="text-[17px] font-semibold">{t("files.title")}</h1>
    </header>
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-6 py-6">
        <div className="flex flex-col items-start gap-3">
          <p className="text-[14px] text-ink">{t("files.unavailable")}</p>
          <button type="button" className="ui-button" onClick={() => dispatch({ type: "toggleAppSettings", open: true, section: "cloudAccount" })}>{t("files.openSettings")}</button>
        </div>
      </div>
    </div>
  </main>;
}
