// Test fixtures wait for the start-up engine read to settle before asserting final states or model defaults: the
// list endpoint itself answers unknown/provisional at once for the first screen.
export async function waitForEnginesSettled(
  url: string,
  options: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<void> {
  const deadline = Date.now() + (options.timeoutMs ?? 20_000);
  for (;;) {
    if (options.signal?.aborted) throw new Error("waitForEnginesSettled cancelled");
    try {
      const timeout = AbortSignal.timeout(1_000);
      const response = await fetch(`${url}/api/instances`, {
        signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
      });
      if (response.ok) {
        const body = await response.json() as { provisional?: boolean; instances?: Array<{ snapshot?: { state?: string } }> };
        if (body.provisional !== true && Array.isArray(body.instances)
          && !body.instances.some((instance) => instance.snapshot?.state === "unknown")) return;
      }
    } catch (error) {
      if (options.signal?.aborted) throw error;
    }
    if (Date.now() >= deadline) throw new Error(`engines did not settle at ${url}`);
    await new Promise((resolve) => setTimeout(resolve, 75));
  }
}
