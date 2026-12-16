import { useEffect, useState } from "react";
import { Gauge } from "lucide-react";

import { t } from "@/lib/i18n";
import { api, type Bot } from "@/state/store";
import { Card, RowIcon, rowCls, RowText } from "./rows";

export function HeavyBotRow({ bot }: { bot: Bot }) {
  const [heavy, setHeavy] = useState(false);
  const memoryOn = bot.memoryEnabled !== false;
  useEffect(() => {
    if (!memoryOn) return;
    let live = true;
    api<{ heavy?: boolean }>(`/api/bots/${bot.id}/system-prompt`).then((preview) => { if (live) setHeavy(preview.heavy === true); }, () => {});
    return () => { live = false; };
  }, [bot.id, memoryOn]);
  if (!memoryOn || !heavy) return null;
  return (
    <Card anchor="heavy">
      <div data-panel-row="heavy" className={rowCls}>
        <RowIcon icon={Gauge} />
        <RowText title={t("botPanel.heavy")} />
      </div>
    </Card>
  );
}
