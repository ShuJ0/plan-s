// Only a Cloud home lends a computer to a turn, so a server with none lends nothing: every gate is open. "Fail-open"
// here means a turn is never held back, refused or credited to a Cloud that will not answer. A build that ships a
// Cloud home substitutes its own factory here; this one reads no store, no routine and no lending memory, and a test
// holds it to that.
export interface CloudLendingDeps {
  [key: string]: unknown;
  directRequest(threadId: string): unknown;
  threadStarter(threadId: string): string | undefined;
  ownerStartedRun(runId: string): boolean;
  memoryChangedBySomeoneElse(botId: string): boolean;
  routineRefused?(threadId: string, runId: string, name: string, used: boolean): void;
  handedSince?(threadId: string, since: number): boolean;
}

export interface CloudLendingTurns {
  checkBackOwnerLine: (capability: unknown) => string | undefined;
  cloudLendingTurn: (capability: unknown) => Record<string, unknown>;
  cloudLendingRefusalNotice: (capability: unknown) => string | null;
  cloudLendingRefusalForBot: (capability: unknown, used?: boolean) => string | null;
  cloudLendingRefusal: (turn: unknown) => null;
  cloudThreadStarters: (threadId: string) => Array<string | undefined>;
  cloudBotOpened: (threadId: string) => boolean;
  cloudLendingView: (capability: { threadId: string }) => boolean;
  cloudReportFromOthers: (message: unknown) => boolean;
  handsOnLending: (capability: unknown) => boolean;
  handedInUnproven: (threadId: string) => void;
  roomTurnStarted: (generation: string, operation: unknown) => void;
  roomTurnEnded: (operation: unknown) => void;
  roomRun: (generation: string) => { requestMessageId?: string; cancelled: boolean } | undefined;
}

/** Every gate open, every answer "no Cloud here". `deps` is accepted and deliberately unread. */
export function createCloudLendingTurns(_deps: CloudLendingDeps): CloudLendingTurns {
  return {
    checkBackOwnerLine: () => undefined,
    cloudLendingTurn: () => ({}),
    cloudLendingRefusalNotice: () => null,
    cloudLendingRefusalForBot: () => null,
    cloudLendingRefusal: () => null,
    cloudThreadStarters: () => [],
    cloudBotOpened: () => false,
    cloudLendingView: () => false,
    cloudReportFromOthers: () => false,
    handsOnLending: () => false,
    handedInUnproven: () => {},
    roomTurnStarted: () => {},
    roomTurnEnded: () => {},
    roomRun: () => undefined,
  };
}
