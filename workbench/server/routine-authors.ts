// Who wrote a routine, when a server's routines can be written from a paired device. This server pairs none: every
// routine belongs to the desktop owner, so no routine is recorded as a device's and `authored` is false. Callers that
// lend a person's computer to a routine read that as "not proven to be the person's", which is the local behaviour.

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
    authored: () => false,
    recorded: () => false,
  };
}

/** The one local instance: with no paired devices there is nothing per-owner to keep. */
export const localRoutineAuthors: RoutineAuthors = createLocalRoutineAuthors();
