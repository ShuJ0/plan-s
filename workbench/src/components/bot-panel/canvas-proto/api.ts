import type { ReactNode } from "react";

import type { Bot } from "@/state/store";

import type { CardDef, CardParam, ParamValue } from "./cards";
import type { useBotSettingsDerived } from "../../bot-settings/useBotSettingsDerived";

export interface CanvasLabels {
  search: string;
  inputs: string;
  outputs: string;
  deleteCard: string;
  reset: string;
  hint: string;
  roleHint: string;
}

/** The card a parameter is wired to, and the value it supplies. */
export interface ParamDriven {
  from: string;
  value: string;
}

export interface CanvasApi {
  bot: Bot;
  onBack?: () => void;
  selectedId: string | number | null;
  selectedDef?: CardDef;
  selectedValues: Record<string, ParamValue>;
  selectedDriven: Record<string, ParamDriven>;
  canvas: ReactNode;
  zoomControls: ReactNode;
  groupControls: ReactNode;
  labels: CanvasLabels;
  derived?: ReturnType<typeof useBotSettingsDerived>;
  field: (param: CardParam, value: ParamValue, onChange: (value: ParamValue) => void, compact?: boolean) => ReactNode;
  setParam: (nodeId: string | number, name: string, value: ParamValue) => void;
  deselect: () => void;
  removeSelected: () => void;
  addFromLibrary: (key: string) => void;
  reset: () => void;
}
