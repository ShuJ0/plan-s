import type { SettingsPageId } from "../settings-index";
import { PlanPage } from "./AccountPages";
import { AppPage, AppearancePage, GeneralPage } from "./AppPages";
import { DataPage, InstallationsPage, SpendingPage, VaultPage } from "./DataPages";
import { AiPage, BotsPage, DesktopsPage, OverviewPage } from "./PlacePages";
import { StoragePage } from "./StoragePage";

const PAGES: Partial<Record<SettingsPageId, () => React.ReactNode>> = {
  overview: OverviewPage, ai: AiPage, bots: BotsPage, desktops: DesktopsPage, vault: VaultPage,
  usage: SpendingPage, storage: StoragePage, data: DataPage, installations: InstallationsPage,
  plan: PlanPage, app: AppPage, general: GeneralPage, appearance: AppearancePage,
};

export function SettingsPageBody({ page }: { page: SettingsPageId }) {
  const Page = PAGES[page] ?? OverviewPage;
  return <Page />;
}
