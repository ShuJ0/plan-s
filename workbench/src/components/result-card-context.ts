import { createContext, type Dispatch, type SetStateAction } from "react";

/** When a result row is drawn inside a ResultCard, its own page chrome steps aside: the card owns the
 * three main actions and the open state, while the page keeps the #164 open/save behavior underneath. */
export interface ResultCardEmbed {
  embedded: true;
  open: boolean;
  setOpen: Dispatch<SetStateAction<boolean>>;
}

export const ResultCardEmbedContext = createContext<ResultCardEmbed | null>(null);
