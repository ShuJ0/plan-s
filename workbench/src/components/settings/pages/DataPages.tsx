import { t } from "@/lib/i18n";
import { ActivitySection } from "../../ActivitySection";
import { AdminOnly } from "../../AdminOnly";
import { AttachmentStorageSettings } from "../../AttachmentStorageSettings";
import { MemoryHelperSettings } from "../../MemoryHelperSettings";
import { SettingsGroup, SettingsRows } from "../../SettingsPrimitives";
import { ThreadCleanupSettings } from "../../ThreadCleanupSettings";
import { UsageSection } from "../../UsageSection";
import { VaultSettings } from "../../VaultSettings";
import { WorkspacesSection } from "../../WorkspacesSection";
import { AdvancedPagePart } from "../AdvancedSection";
import { useSettingsShell } from "../settings-shell";

export function VaultPage() {
  return <div data-settings-block="saved" className="flex flex-col gap-6"><VaultSettings /></div>;
}

export function SpendingPage() {
  return <div data-settings-block="summary" className="flex flex-col gap-6"><AdminOnly note="settings.adminOnly.usage"><UsageSection /></AdminOnly></div>;
}

export function DataPage() {
  const { ctx } = useSettingsShell();
  return <>
    <SettingsGroup label="Memory runtime" block="memory-helper"><SettingsRows><MemoryHelperSettings /></SettingsRows></SettingsGroup>
    <AdvancedPagePart anchor="storage"><SettingsGroup label={t("settings.data.storage")} block="storage">
      <SettingsRows><AttachmentStorageSettings /></SettingsRows>
    </SettingsGroup></AdvancedPagePart>
    {ctx.advanced && <ThreadCleanupSettings />}
    {!ctx.desktop && ctx.admin && <AdvancedPagePart anchor="activity"><ActivitySection /></AdvancedPagePart>}
  </>;
}

export function InstallationsPage() {
  return <WorkspacesSection />;
}
