import { useEffect } from "react";

import { CanvasPage } from "./CanvasPage";
import { useBotSettingsDerived } from "../bot-settings/useBotSettingsDerived";
import { closeCanvas, useCanvasBotId } from "@/lib/canvas-open";
import { useStoreSelector } from "@/state/store-select";
import type { Bot } from "@/state/store";

export function CanvasHost() {
  const botId = useCanvasBotId();
  const bot = useStoreSelector((state) => (botId ? state.bots.find((item) => item.id === botId) ?? null : null));
  const settingsOpen = useStoreSelector((state) => state.settingsOpen);

  // The canvas is entered from the bot panel, so it leaves with it.
  useEffect(() => {
    if (!settingsOpen) closeCanvas();
  }, [settingsOpen]);

  if (!bot) return null;
  return <CanvasHostBody bot={bot} />;
}

function CanvasHostBody({ bot }: { bot: Bot }) {
  const derived = useBotSettingsDerived(bot);
  return <CanvasPage bot={bot} derived={derived} onBack={closeCanvas} />;
}
