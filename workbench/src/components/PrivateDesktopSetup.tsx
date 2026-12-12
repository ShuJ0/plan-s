import { useState } from "react";
import type { ReactNode } from "react";
import { AlertTriangle, Check, Loader2, RotateCcw } from "lucide-react";

import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { localizeComputerProblem } from "@/lib/computer-messages";
import { lumeDesktopChecks } from "@/lib/lume-setup";
import { Card, CommandLine } from "./SettingsPrimitives";

export type Action = "pull" | "run" | "start" | "stop" | "remove" | "recreate";

/** The fields the setup steps read; a container status and a Lume status both describe them. */
export interface PrivateDesktopSetupStatus {
  backend?: "container" | "lume";
  runtime: string | null;
  daemonUp: boolean;
  image: boolean;
  imageMatches: boolean;
  managed: boolean;
  container: "running" | "stopped" | "missing";
  network: "loopback" | "unsafe" | "unknown";
  security: "hardened" | "unsafe" | "unknown";
  persistence: "durable" | "unsafe" | "unknown";
  ready: boolean;
  problem: string | null;
  mode: "shared" | "per-bot" | "pool";
  stop_reason?: "idle" | null;
  lume?: { vm: string; user: string };
  container_name: string;
  commands: {
    install: string | null;
    runtimeStart: string | null;
    pull: string | null;
    run: string | null;
    start: string | null;
    stop: string | null;
    remove: string | null;
    view: string;
  };
}

/** A numbered step: the 20 px ink 6% circle centred in the 32 px leading slot, its text at the icon-card edge. */
function Step({ n, title, done, children }: { n: number; title: string; done: boolean; children?: ReactNode }) {
  return (
    <div className="flex gap-3" data-vm-step={n}>
      <span className="flex size-8 shrink-0 items-start justify-center pt-0.5">
        <span aria-hidden="true" className="flex size-5 items-center justify-center rounded-full bg-ink/[0.06] text-[12px] font-medium leading-4 text-ink-secondary">
          {done ? <Check size={12} /> : n}
        </span>
      </span>
      <div className="min-w-0 flex-1">
        <div className={cn("text-[14px] leading-5", done ? "text-ink-secondary" : "text-ink")}>{title}</div>
        {!done && children && <div className="mt-2 flex flex-col items-start gap-2 [&>*]:max-w-full">{children}</div>}
      </div>
    </div>
  );
}

export function ActionButton({
  action,
  pending,
  children,
  onClick,
  danger = false,
}: {
  action: Action;
  pending: Action | null;
  children: ReactNode;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      aria-busy={pending === action}
      disabled={pending !== null}
      data-danger={danger ? "" : undefined}
      className={cn(danger ? "settings-quiet flex cursor-pointer items-center gap-1.5" : "ui-button ui-button-md cursor-pointer rounded-full", "disabled:opacity-50")}
    >
      {pending === action && <Loader2 size={13} className="animate-spin" />}
      {children}
    </button>
  );
}

/** A command, behind a quiet Show (no native triangle). */
function ShowCommand({ label, command }: { label: string; command: string }) {
  const [open, setOpen] = useState(false);
  return <div className="flex w-full flex-col gap-2">
    <button type="button" aria-expanded={open} className="settings-quiet -ml-1.5 cursor-pointer self-start" onClick={() => setOpen((value) => !value)}>{label}</button>
    {open && <CommandLine command={command} />}
  </div>;
}

/** The setup steps in the backend's own words: a container runtime and image, or the person's own Lume VM. */
export function PrivateDesktopSetupCard({ status, pending, act }: {
  status: PrivateDesktopSetupStatus | null;
  pending: Action | null;
  act: (action: Action) => Promise<void>;
}) {
  const c = status?.commands;
  const lume = status?.backend === "lume";
  const ready = status?.ready === true;
  const perBot = status?.mode === "per-bot";
  const perBotRuntimeUnsupported = perBot && status?.runtime === "container";
  // A container desktop is replaced when its image or safety facts are not this release's; a Lume VM is not ours to replace.
  const needsRecreate = !lume && Boolean(
    status &&
      status.container !== "missing" &&
      (!status.imageMatches ||
        !status.managed ||
        status.network === "unsafe" ||
        status.security === "unsafe" ||
        status.persistence === "unsafe"),
  );
  const checks = lumeDesktopChecks(status);
  const vm = status?.lume?.vm ?? status?.container_name ?? "";
  const user = status?.lume?.user ?? "";
  const problem = lume ? localizeComputerProblem(status?.problem) : status?.problem;

  return (
    <Card title={t("vm.setup.title")} subtitle={lume ? t("vm.setup.lumeSubtitle") : t("vm.setup.subtitle")}>
      <div className="flex flex-col gap-4">
        {lume ? (
          <>
            <Step n={1} title={t("vm.setup.lumeStep1", { vm })} done={checks.ssh}>
              <div className="text-[13px] leading-[18px] text-ink-secondary">{t("vm.setup.lumeStep1Detail", { vm, user })}</div>
            </Step>

            <Step n={2} title={t("vm.setup.lumeStep2")} done={checks.signedIn}>
              <div className="text-[13px] leading-[18px] text-ink-secondary">{t("vm.setup.lumeStep2Detail", { vm, user })}</div>
            </Step>

            <Step n={3} title={t("vm.setup.lumeStep3")} done={checks.driver}>
              <div className="text-[13px] leading-[18px] text-ink-secondary">{t("vm.setup.lumeStep3Detail", { vm })}</div>
            </Step>
          </>
        ) : (
          <>
            <Step n={1} title={t("vm.setup.step1")} done={Boolean(status?.runtime)}>
              <div className="text-[13px] leading-relaxed text-ink-secondary">
                {t("vm.setup.step1Detail")}
              </div>
              {c?.install ? (
                <CommandLine command={c.install} />
              ) : (
                <a href="https://podman.io/docs/installation" target="_blank" rel="noreferrer" className="text-[13px] text-accent hover:underline">
                  {t("vm.setup.podmanGuide")}
                </a>
              )}
            </Step>

            <Step
              n={2}
              title={
                status?.runtime && !status.daemonUp
                  ? t("vm.setup.step2Open", { runtime: status.runtime })
                  : t("vm.setup.step2")
              }
              done={Boolean(status?.daemonUp)}
            >
              {!status?.runtime ? null : c?.runtimeStart ? (
                <CommandLine command={c.runtimeStart} />
              ) : (
                <div className="text-[13px] text-ink-secondary">{t("vm.setup.step2Detail")}</div>
              )}
            </Step>

            <Step n={3} title={t("vm.setup.step3")} done={Boolean(status?.image)}>
              {status?.daemonUp && (
                <ActionButton action="pull" pending={pending} onClick={() => void act("pull")}>{t("vm.setup.prepare")}</ActionButton>
              )}
              {c?.pull && <ShowCommand label={t("vm.setup.showPull")} command={c.pull} />}
            </Step>
          </>
        )}

        <Step
          n={4}
          title={
            lume
              ? t("vm.setup.lumeStep4")
              : perBot
                ? t("vm.setup.step4PerBot")
                : needsRecreate
                  ? t("vm.setup.step4Recreate")
                  : t("vm.setup.step4")
          }
          done={lume ? ready : !perBot && ready}
        >
          {lume ? (
            status?.container === "stopped" ? (
              <>
                <p className="text-[13px] text-ink-secondary">{t(status.stop_reason === "idle" ? "vm.stopped.idle" : "vm.stopped.detail")}</p>
                <ActionButton action="start" pending={pending} onClick={() => void act("start")}>{t("vm.setup.start")}</ActionButton>
              </>
            ) : problem ? (
              <div className="flex gap-2 text-[13px] text-warning">
                <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                <span>{problem}</span>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-[13px] text-ink-secondary"><Loader2 size={13} className="animate-spin" /> {t("vm.setup.waiting")}</div>
            )
          ) : perBot ? (
            <div className="text-[13px] leading-relaxed text-ink-secondary">
              {perBotRuntimeUnsupported
                ? t("vm.setup.applePort")
                : t("vm.setup.perBotHint")}
            </div>
          ) : needsRecreate ? (
            <>
              <div className="flex gap-2 text-[13px] text-warning">
                <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                <span>{status?.problem}</span>
              </div>
              {status?.image ? (
                <ActionButton action="recreate" pending={pending} onClick={() => void act("recreate")} danger>
                  <RotateCcw size={13} /> {t("vm.setup.recreate")}
                </ActionButton>
              ) : (
                <div className="text-[13px] text-ink-secondary">{t("vm.setup.prepareFirst")}</div>
              )}
            </>
          ) : status?.container === "stopped" ? (
            <>
              <p className="text-[13px] text-ink-secondary">{t(status.stop_reason === "idle" ? "vm.stopped.idle" : "vm.stopped.detail")}</p>
              <ActionButton action="start" pending={pending} onClick={() => void act("start")}>{t("vm.setup.start")}</ActionButton>
            </>
          ) : status?.container === "running" ? (
            <div className="flex items-center gap-2 text-[13px] text-ink-secondary"><Loader2 size={13} className="animate-spin" /> {t("vm.setup.waiting")}</div>
          ) : status?.image ? (
            <>
              <ActionButton action="run" pending={pending} onClick={() => void act("run")}>{t("vm.setup.start")}</ActionButton>
              <p className="text-[13px] leading-relaxed text-ink-secondary">{t("vm.setup.idleHint")}</p>
            </>
          ) : null}
          {c?.run && <ShowCommand label={t("vm.setup.showCommand")} command={c.run} />}
        </Step>
      </div>
    </Card>
  );
}
