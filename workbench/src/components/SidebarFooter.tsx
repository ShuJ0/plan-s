import { ChevronDown, ChevronRight, Rocket, Settings as SettingsIcon, UsersRound, Zap } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import { sameFields, useStoreDispatch, useStoreSelector } from "@/state/store-select";

import { endCloudHowTo, useWorkspacePlace, type WorkspacePlace } from "./DesktopWorkspaceSwitcher";
import { SidebarBottomButtons, SidebarFooterNav, useAutomationsNeedYou } from "./SidebarFooterNav";
import { SidebarProfileMenu, type ArchivedBots } from "./SidebarProfileMenu";
import { UpdateIndicator } from "./UpdateIndicator";

export function useSimplePlace(): WorkspacePlace {
  const { cloudHome, howTo } = useStoreSelector((state) => ({ cloudHome: state.config?.cloudHome === true, howTo: state.cloudHowTo }), sameFields);
  const dispatch = useStoreDispatch();
  return useWorkspacePlace({ cloudHome, howTo, onMenuClosed: () => endCloudHowTo(dispatch) });
}

export function SidebarPlaceStatus({ place, className }: { place: WorkspacePlace; className?: string }) {
  if (place.error) return <p role="alert" className={cn("text-[12px] text-danger", className)}>{place.error}</p>;
  if (place.waking) return <p role="status" data-cloud-waking className={cn("text-[12px] text-ink-secondary", className)}>{place.waking}</p>;
  return null;
}

/** The shell is a local workbench: the account chip is a plain way into Settings, with no sign-in behind it. */
function WorkbenchSettingsButton() {
  const dispatch = useStoreDispatch();
  const label = t("sidebar.menu.settings");
  return (
    <button
      type="button"
      data-workbench-settings=""
      aria-label={label}
      title={label}
      onClick={() => dispatch({ type: "toggleAppSettings", open: true, section: "overview" })}
      className="inline-flex size-10 shrink-0 items-center justify-center rounded-full border border-hairline/70 bg-card text-ink-secondary hover:bg-raised hover:text-ink"
    >
      <SettingsIcon size={17} aria-hidden="true" />
    </button>
  );
}

const SIMPLE_TOOL = "flex size-8 shrink-0 items-center justify-center rounded-lg text-ink-secondary transition-colors hover:bg-ink/[0.06] hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

function SimpleToolsRow() {
  const dispatch = useStoreDispatch();
  const automationsNeedYou = useAutomationsNeedYou();
  return (
    <div data-sidebar-simple-tools="" className="flex items-center gap-1 pb-1">
      <button type="button" data-sidebar-nav="automations" aria-label={t("sidebar.nav.automations")} title={t("sidebar.nav.automations")} onClick={() => dispatch({ type: "showRoutines", view: "list" })} className={cn(SIMPLE_TOOL, "relative")}>
        <Zap size={16} aria-hidden="true" />
        {automationsNeedYou && <span aria-hidden="true" className="absolute right-1 top-1 size-1.5 rounded-full bg-danger" />}
      </button>
      <button type="button" data-sidebar-nav="team-map" aria-label={t("sidebar.nav.teamMap")} title={t("sidebar.nav.teamMap")} onClick={() => dispatch({ type: "showTeamMap" })} className={SIMPLE_TOOL}>
        <UsersRound size={16} aria-hidden="true" />
      </button>
      <button type="button" data-sidebar-nav="published-apps" aria-label={t("sidebar.nav.publishedApps")} title={t("sidebar.nav.publishedApps")} onClick={() => dispatch({ type: "showPublishedApps" })} className={SIMPLE_TOOL}>
        <Rocket size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

function SimpleSidebarFooter({ framed }: { framed: boolean }) {
  const place = useSimplePlace();
  return (
    <div data-sidebar-footer="simple" className="px-4 pb-4 pt-2">
      <SidebarPlaceStatus place={place} className="mb-2 px-1" />
      <SimpleToolsRow />
      <div className="flex items-center gap-2">
        {!framed && <WorkbenchSettingsButton />}
        <UpdateIndicator />
      </div>
    </div>
  );
}

function ToolsFoldButton({ collapsed, alert, onToggle }: { collapsed: boolean; alert: boolean; onToggle?: () => void }) {
  if (!onToggle) return null;
  const label = t(collapsed ? "sidebar.section.expand" : "sidebar.section.collapse", { name: t("sidebar.tools") });
  const Chevron = collapsed ? ChevronRight : ChevronDown;
  return (
    <button
      type="button"
      data-sidebar-tools-fold=""
      data-tour={collapsed ? "tools" : undefined}
      aria-expanded={!collapsed}
      aria-label={label}
      title={label}
      onClick={onToggle}
      className="relative mx-auto flex size-[46px] shrink-0 items-center justify-center rounded-xl text-ink-secondary hover:bg-raised hover:text-ink"
    >
      <Chevron size={18} aria-hidden="true" />
      {alert && <span data-testid="section-alert" aria-hidden="true" className="absolute end-2 top-2 size-2 rounded-full bg-danger" />}
    </button>
  );
}

export function SidebarFooter({ density, simple = false, framed = false, toolsCollapsed, onToggleTools }: {
  density: SidebarDensity;
  simple?: boolean;
  framed?: boolean;
  owner?: string | null;
  archived?: ArchivedBots;
  toolsCollapsed: boolean;
  onToggleTools?: () => void;
}) {
  const automationsNeedYou = useAutomationsNeedYou();
  if (simple) return <SimpleSidebarFooter framed={framed} />;
  const icons = density === "icons";
  const toolsOpen = !icons || !toolsCollapsed;
  return (
    <div className={cn("pb-3 pt-2", icons ? "flex flex-col items-center gap-1 px-2" : "px-3")}>
      {icons && <ToolsFoldButton collapsed={toolsCollapsed} alert={toolsCollapsed && automationsNeedYou} onToggle={onToggleTools} />}
      {toolsOpen && <SidebarFooterNav density={density} collapsed={toolsCollapsed} onToggleCollapsed={onToggleTools} />}
      {icons ? (
        <>
          <div className="flex flex-col items-center justify-center gap-1">
            <UpdateIndicator />
            <SidebarProfileMenu iconOnly />
          </div>
        </>
      ) : (
        <>
                  <div className="flex items-center gap-1 not-first:mt-3">
            <div className="min-w-0 flex-1">
              <SidebarProfileMenu />
            </div>
            <SidebarBottomButtons />
          </div>
        </>
      )}
    </div>
  );
}
