// A setting's own control in the conversation (app_settings show_card). The row names the setting; the control reads
// and changes the app directly, so nothing it shows goes through the bot.
import { lazy, Suspense, type ReactNode } from "react";

import type { Message } from "@/state/store";
import type { SettingsCardId } from "../../shared/app-settings";
import { SettingsLook } from "./SettingsPrimitives";

const AiSignIn = lazy(() => import("./EnginesSettings").then((module) => ({ default: module.AiSignInSettings })));

const CARDS: Record<SettingsCardId, () => ReactNode> = {
  "ai-sign-in": () => <AiSignIn />,
};

export function SettingsCard({ message }: { message: Message }) {
  const control = message.settingsCard && Object.hasOwn(CARDS, message.settingsCard.id) ? CARDS[message.settingsCard.id] : null;
  if (!control) return <p dir="auto" className="max-w-[600px] text-[15px] leading-relaxed text-ink">{message.text}</p>;
  return (
    <SettingsLook.Provider value={true}>
      <div data-settings-card={message.settingsCard!.id} data-settings-look="simple" className="flex w-full max-w-[600px] flex-col gap-2">
        <Suspense fallback={null}>{control()}</Suspense>
      </div>
    </SettingsLook.Provider>
  );
}
