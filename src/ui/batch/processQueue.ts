interface Hooks<T> {
  onStart?: (item: T, index: number) => void;
  onDone?: (item: T, index: number) => void;
  onError?: (item: T, index: number, error: unknown) => void;
  signal?: AbortSignal;
}

/** Runs the worker for one item at a time. A failing item is reported and the rest still run. */
export async function runQueue<T>(items: T[], worker: (item: T, index: number) => Promise<void>, hooks: Hooks<T>): Promise<void> {
  for (let i = 0; i < items.length; i++) {
    if (hooks.signal?.aborted) return;
    hooks.onStart?.(items[i], i);
    try {
      await worker(items[i], i);
      hooks.onDone?.(items[i], i);
    } catch (e) {
      hooks.onError?.(items[i], i, e);
    }
  }
}
