/**
 * The longest a turn waits for memory reads once it needs them. The reads still run when the turn starts,
 * so setup time is free, but a slow or hanging helper can never hold the prompt past this budget.
 */
export const TURN_MEMORY_WAIT_MS = 120;

export function createTurnMemoryWait(budgetMs = TURN_MEMORY_WAIT_MS) {
  const controller = new AbortController();
  let deadlineAt: number | null = null;
  const within = <T>(task: Promise<T>, fallback: T): Promise<T> =>
    new Promise<T>((resolve) => {
      deadlineAt ??= Date.now() + budgetMs;
      let done = false;
      const finish = (value: T) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => {
        if (!controller.signal.aborted) {
          const error = new Error("turn memory wait exceeded");
          error.name = "AbortError";
          controller.abort(error);
        }
        finish(fallback);
      }, Math.max(0, deadlineAt - Date.now()));
      timer.unref?.();
      task.then((value) => finish(value ?? fallback), () => finish(fallback));
    });
  return { signal: controller.signal, within };
}
