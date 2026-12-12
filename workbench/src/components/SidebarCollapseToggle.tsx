import type { CSSProperties } from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { setSidebarDensity, useSidebarDensity } from "@/lib/sidebar-preferences";
import { SIMPLE_TOP_TOGGLE } from "./SidebarSimpleTop";

export function SidebarCollapseToggle({ advanced = false, icons = false, bar, style, forced = false }: { advanced?: boolean; icons?: boolean; bar?: string; style?: CSSProperties; forced?: boolean }) {
  const density = useSidebarDensity();
  const folded = forced || density === "icons";
  const label = t(folded ? "sidebar.expand" : "sidebar.collapse");
  const Icon = folded ? PanelLeftOpen : PanelLeftClose;
  return (
    <button
      type="button"
      data-sidebar-collapse-toggle=""
      aria-label={label}
      aria-expanded={!folded}
      disabled={forced}
      title={forced ? t("sidebar.foldedByPanel") : label}
      onClick={() => setSidebarDensity(folded ? "comfortable" : "icons")}
      style={style}
      className={cn(bar ?? (advanced
        ? cn("flex shrink-0 items-center justify-center text-ink-secondary transition-colors hover:bg-ink/[0.06] hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus", icons ? "size-[46px] rounded-xl" : "size-8 rounded-full")
        : SIMPLE_TOP_TOGGLE), forced && "opacity-40")}
    >
      <Icon size={bar ? 15 : advanced && icons ? 20 : 18} aria-hidden="true" />
    </button>
  );
}
