import { useEffect } from "react";

import { CanvasPage } from "./CanvasPage";
import { useBotSettingsDerived } from "../bot-settings/useBotSettingsDerived";
import { closeCanvas, useCanvasBotId } from "@/lib/canvas-open";
import { useAdvancedMode } from "@/lib/interface-mode";
import { useStoreSelector } from "@/state/store-select";
import type { Bot } from "@/state/store";

export function CanvasHost() {
  const botId = useCanvasBotId();
  const advanced = useAdvancedMode();
  const bot = useStoreSelector((state) => (botId ? state.bots.find((item) => item.id === botId) ?? null : null));
  const settingsOpen = useStoreSelector((state) => state.settingsOpen);

  // The canvas is entered from the bot panel in Advanced mode, so it leaves with either.
  useEffect(() => {
    if (!settingsOpen || !advanced) closeCanvas();
  }, [settingsOpen, advanced]);

  if (!bot || !advanced) return null;
  return <CanvasHostBody bot={bot} />;
}

function CanvasHostBody({ bot }: { bot: Bot }) {
  const derived = useBotSettingsDerived(bot);
  return <CanvasPage bot={bot} derived={derived} onBack={closeCanvas} />;
}
