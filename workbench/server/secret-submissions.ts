// Credential submissions in flight: which card is being saved, and which bot, thread or room a destructive change must wait for.
// The phone relay that once carried them is gone; the registry stays because the live routes and card host still guard on it.
export class PhoneSecretError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "PhoneSecretError";
    this.status = status;
  }
}

export class PhoneSecretSubmissionRegistry {
  private readonly active = new Map<
    string,
    {
      operationId: string;
      promise: Promise<void>;
      resources: ReadonlySet<string>;
    }
  >();
  private readonly mutations = new Set<string>();

  private resources(scope: {
    botId?: string;
    threadId?: string;
    groupId?: string;
  }): Set<string> {
    return new Set([
      ...(scope.botId ? [`bot:${scope.botId}`] : []),
      ...(scope.threadId ? [`thread:${scope.threadId}`] : []),
      ...(scope.groupId ? [`group:${scope.groupId}`] : []),
    ]);
  }

  private hasActiveResource(resources: ReadonlySet<string>): boolean {
    return [...this.active.values()].some((entry) =>
      [...resources].some((resource) => entry.resources.has(resource))
    );
  }

  has(cardKey: string): boolean {
    return this.active.has(cardKey);
  }

  hasBot(botId: string): boolean {
    return this.hasActiveResource(this.resources({ botId }));
  }

  hasThread(threadId: string): boolean {
    return this.hasActiveResource(this.resources({ threadId }));
  }

  hasGroup(groupId: string): boolean {
    return this.hasActiveResource(this.resources({ groupId }));
  }

  /** Claim before the first await, so a submission and a destructive mutation never both pass preflight while the OS store is slow. */
  claimMutation(scope: {
    botId?: string;
    threadId?: string;
    groupId?: string;
  }): (() => void) | null {
    const resources = this.resources(scope);
    if (
      resources.size === 0 ||
      this.hasActiveResource(resources) ||
      [...resources].some((resource) => this.mutations.has(resource))
    ) {
      return null;
    }
    for (const resource of resources) this.mutations.add(resource);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      for (const resource of resources) this.mutations.delete(resource);
    };
  }

  async run(
    scope: { cardKey: string; botId: string; threadId: string; groupId?: string },
    operationId: string,
    work: () => Promise<void>,
  ): Promise<void> {
    const running = this.active.get(scope.cardKey);
    if (running) {
      if (running.operationId !== operationId) {
        throw new PhoneSecretError("Another credential submission is already being saved", 409);
      }
      await running.promise;
      return;
    }

    const resources = this.resources(scope);
    if ([...resources].some((resource) => this.mutations.has(resource))) {
      throw new PhoneSecretError("This credential request is being changed. Try again.", 409);
    }

    // One microtask of deferral lets the registry publish the entry before decrypt/save, so no callback slips a competing transition in.
    const promise = Promise.resolve().then(work);
    const entry = { operationId, promise, resources };
    this.active.set(scope.cardKey, entry);
    try {
      await promise;
    } finally {
      if (this.active.get(scope.cardKey) === entry) this.active.delete(scope.cardKey);
    }
  }
}
