/** A bounded in-memory set of send proofs. Kept only for this process, so a restart forgets them all. */
export interface SendRegistry {
  note(key: string): void;
  has(key: string): boolean;
}

export function createSendRegistry(limit = 10_000): SendRegistry {
  const seen = new Set<string>();
  return {
    note(key) {
      seen.add(key);
      if (seen.size > limit) {
        const oldest = seen.values().next().value;
        if (oldest !== undefined) seen.delete(oldest);
      }
    },
    has(key) {
      return seen.has(key);
    },
  };
}
