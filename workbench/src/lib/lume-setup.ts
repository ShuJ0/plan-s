import { lumeProblemStage } from "./computer-messages";

export type LumeDesktopChecks = { ssh: boolean; signedIn: boolean; driver: boolean };

const NOTHING: LumeDesktopChecks = { ssh: false, signedIn: false, driver: false };

/** What a running Lume desktop has already proven: SSH answers, its screen is signed in, then Cua Driver runs there. */
export function lumeDesktopChecks(
  status: { container?: "running" | "stopped" | "missing"; problem?: string | null } | null | undefined,
): LumeDesktopChecks {
  if (status?.container !== "running") return NOTHING;
  switch (lumeProblemStage(status.problem)) {
    case "ready": return { ssh: true, signedIn: true, driver: true };
    case "console": return { ssh: true, signedIn: false, driver: false };
    case "driver": return { ssh: true, signedIn: true, driver: false };
    default: return NOTHING;
  }
}
