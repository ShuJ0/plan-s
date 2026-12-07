// Who wrote a routine, when a server's routines can be written from a paired device. This server has no per-device
// writers: every routine belongs to the one person who signs in, so `authored` is true. Callers that lend a person's
// computer to a routine still refuse one a chat card proposed (it keeps its source thread) and one a package brought.

export interface RoutineAuthors {
  record(routineId: string, routine: unknown): void;
  forget(routineId: string): void;
  remove(routineId: string): void;
  wrote(routineId: string, ownerKey: string): void;
  writer(routineId: string): string | undefined;
  authored(routineId: string, routine: unknown): boolean;
  recorded(routineId: string): boolean;
}

export function createLocalRoutineAuthors(): RoutineAuthors {
  return {
    record: () => {},
    forget: () => {},
    remove: () => {},
    wrote: () => {},
    writer: () => undefined,
    authored: () => true,
    recorded: () => false,
  };
}

/** The one local instance: with no paired devices there is nothing per-owner to keep. */
export const localRoutineAuthors: RoutineAuthors = createLocalRoutineAuthors();
