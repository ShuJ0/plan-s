// "This computer and My Cloud together" was a feature of the removed Cloud: its electron bridge is gone, so
// every read is "no other place". The module stays as a shim so the sidebar, one list and place rows keep their shapes.

export type ArrangedBot = any;
export type BotHome = any;
export type PlaceBotRow = any;
export type PlacesTogetherState = any;
export type NewBotChoice = any;

export const placedKey = (home: BotHome, id: string): string => `${home}:${id}`;

export function matchingRows(rows: readonly PlaceBotRow[], query: string): PlaceBotRow[] {
  const wanted = query.trim().toLowerCase();
  return wanted ? rows.filter((row) => row.name.toLowerCase().includes(wanted) || (row.title ?? "").toLowerCase().includes(wanted)) : [...rows];
}

export function usePlacesTogether(): PlacesTogetherState | null {
  return null;
}

export function usePlacesTogetherPart<T>(select: (state: PlacesTogetherState | null) => T): T {
  return select(null);
}

export async function setPlacesTogether(_on: boolean, _from?: "notice"): Promise<void> {
  return;
}

export function useTogetherNoticeDue(): boolean | null {
  return false;
}

export function useTogetherNoticeDrawn(): boolean {
  return false;
}

export async function togetherNoticeShown(): Promise<void> {
  return;
}

export function togetherNoticeDone(): void {}

export async function togetherSlideShown(): Promise<void> {
  return;
}

export async function setTogetherCommands(_on: boolean): Promise<boolean> {
  return false;
}

export function arrangeOneList(entries: readonly ArrangedBot[]): Promise<boolean> {
  return Promise.resolve(!entries.length);
}

export function openOtherPlaceBot(_id: string): void {}

export function resetPlacesTogetherForTest(): void {}

export function newBotDifference(_hereAis: readonly string[], choice: (Pick<NewBotChoice, "home" | "state"> & { ais: readonly string[] | null }) | null):
  { kind: "asleep" } | { kind: "noAi" } | { kind: "ais"; onlyThere: string[]; onlyHere: string[] } | null {
  return null;
}

export function aiLabel(name: string, kind: string, engineName: (kind: string) => string): string {
  return /\S@\S/.test(name) ? engineName(kind) : name;
}

export function readNewBotChoice(): Promise<NewBotChoice | null> {
  return Promise.resolve(null);
}

export function newBotInOtherPlace(): void {}

export function useNewBotFromOtherPlace(_ready: boolean, _make: () => void): void {}
