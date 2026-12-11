import { FileText, Globe, Monitor, Signpost, Sparkles, Terminal, Users } from "lucide-react";

import { appMeta } from "../../../shared/skill-burger/apps";
import type { BurgerLayer } from "../../../shared/skill-burger/layers";
import { cn } from "@/lib/cn";
import { ServiceIcon } from "../ServiceIcon";

/** One layer's icon: the app's own mark, or a plain icon for a command, a file, a page or the AI. */
export function LayerIcon({ kind, app }: { kind: BurgerLayer["kind"]; app?: string }) {
  if (kind === "app" && app) {
    const meta = appMeta(app);
    return <ServiceIcon card={{ slug: app, logo: meta.logo, domain: meta.domain, label: meta.label }} className="size-4 shrink-0 rounded-[4px] text-[10px]" />;
  }
  const Icon = kind === "shell" ? Terminal : kind === "file" ? FileText : kind === "browser" ? Globe : kind === "computer" ? Monitor : kind === "decide" ? Signpost : kind === "delegate" ? Users : Sparkles;
  return <Icon size={16} aria-hidden="true" className={cn("shrink-0", kind === "ai" ? "text-accent-text" : "text-ink-secondary")} />;
}
