import { useRef } from "react";
import { Check, LogOut, Plus, UserRound, X } from "lucide-react";
type AccountsView = any;
type AccountSwitchResult = any;
type RailOpenResult = any;
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { Layer } from "./Layer";
import { useModalDialog } from "../hooks/use-modal-dialog";
import type { SidebarMenuItem } from "./SidebarPopoverMenu";

const SCREEN = "flex flex-col gap-5 px-6 pb-6 pt-5";
const SHEET = "rounded-2xl border-[0.5px] border-ink/10 bg-app text-ink";
const CLOSE = "flex size-8 items-center justify-center rounded-full text-ink-secondary transition-colors hover:bg-ink/[0.06] hover:text-ink motion-reduce:transition-none";
const Heading = ({ title, sub }: { title: string; sub?: string }) => <div className="flex flex-col gap-1 pe-10">
  <h2 className="text-[17px] font-medium leading-6 tracking-[-0.008em] text-ink outline-none! [text-wrap:balance]">{title}</h2>
  {sub && <p className="text-[14px] leading-5 text-ink-secondary [text-wrap:pretty]">{sub}</p>}
</div>;

export interface AccountsAccess {
  /** This app's own page: who is signed in. Any other page has none. */
  view: AccountsView | null;
  /** Another page: main opens the sheet on the rail's page for it. */
  openSheet: (() => void) | null;
  /** No rail stands beside this page, so its ＋ can't be where another account is added. */
  noRail: boolean;
  signOut(id: string): void;
  add(email?: string): void;
}

/** What a click or sign-out that didn't go through says; null when it went through. */
export function switchNote(result: Pick<RailOpenResult | AccountSwitchResult, "outcome">): string | null {
  switch (result.outcome) {
    case "moving": return t("accounts.moving");
    case "gone": return t("accounts.gone");
    case "failed": return t("accounts.failed");
    default: return null;
  }
}

/** Whether main will open the accounts sheet from this page. This build has no Cloud account bridge, so never. */
export function useSheetOffered(_enabled = true): boolean {
  return false;
}

/** Who is signed in on this device, on this app's own page. This build has no Cloud account bridge, so nobody. */
export function useAccounts(): AccountsAccess & { sheet: { email: string | null; note: string | null } | null; closeSheet(): void } {
  return {
    view: null,
    openSheet: null,
    noRail: false,
    signOut: () => {},
    add: () => {},
    sheet: null,
    closeSheet: () => {},
  };
}

/** The You menu's last rows: who is signed in here and Sign out. The other accounts are on the rail, and so is Add another account,
 * in its ＋; with no rail beside this page (nothing to list but This computer, or the person hid it) it is here. On another page,
 * one row that opens the sheet, with no address. Signed out: nothing, as Settings has the sign-in. */
export function accountMenuItems({ view, openSheet, noRail, signOut, add }: AccountsAccess): SidebarMenuItem[] {
  if (openSheet) return [{ key: "accounts-sheet", label: t("accounts.manage"), icon: <UserRound size={16} />, onSelect: openSheet }];
  const active = view?.active;
  if (!active) return [];
  // The menu's header already names the account in use: its own row shows only when it needs signing in again.
  return [
    ...(active.signIn ? [{ key: "accounts-active", label: active.email, title: active.email, icon: <Check size={16} />, subtitle: t("accounts.needsSignIn"), onSelect: () => add(active.email) }] : []),
    ...(noRail ? [{ key: "accounts-add", label: t("accounts.add"), icon: <Plus size={16} />, onSelect: () => add() }] : []),
    { key: "accounts-sign-out", label: t("accounts.signOut"), icon: <LogOut size={16} />, onSelect: () => signOut(active.id) },
  ];
}

/** The You menu's row for the Workbench Cloud page, on this app's own page: Sign in while nobody is signed in here, so whoever was
 * told to sign in finds the words. Any other page knows nothing of who is signed in. */
export function cloudRowLabel(view: AccountsView | null): string {
  return t(view && !view.active ? "accounts.signIn" : "settings.section.cloudAccount");
}

/** Over any place's page, on the rail's own page, or over this computer's: who is signed in here and Sign out, or a plain line
 * (`note`). This build has no Cloud account bridge, so the sheet only says what it was handed. */
export function AccountsSheet({ onClose, note = null }: { onClose: () => void; adding?: string | null; note?: string | null }) {
  const dialog = useRef<HTMLDivElement>(null);
  useModalDialog(dialog, onClose);
  return <Layer modal><div className="ui-scrim fixed inset-0 z-[60] flex items-center justify-center p-4" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t("accounts.title")} data-accounts-sheet className={cn(SHEET, "relative w-full max-w-[420px] outline-none")}>
      <button type="button" onClick={onClose} aria-label={t("accounts.close")} className={cn(CLOSE, "absolute end-4 top-4 z-10")}><X size={16} /></button>
      <div className={SCREEN}>
        <Heading title={t("accounts.title")} />
        {note && <p role="status" data-accounts-note className="text-[13px] leading-5 text-ink-secondary">{note}</p>}
      </div>
    </div>
  </div></Layer>;
}

/** The sheet as the rail's page keeps it: asked for by main. This build has no Cloud account bridge, so it never opens. */
export function useAccountsSheet(): { open: boolean; close: () => void } {
  return { open: false, close: () => {} };
}
