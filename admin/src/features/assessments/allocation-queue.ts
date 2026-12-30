import { ApiError } from "@/lib/api";

// Only the allocation endpoint signals temporary admission failures with Retry-After.
export async function queuedAllocation<T>(run: () => Promise<T>, signal: AbortSignal, waiting: (seconds: number) => void) {
  for (let attempts = 0; ; attempts++) {
    signal.throwIfAborted();
    try {
      const result = await run();
      signal.throwIfAborted();
      return result;
    } catch (cause) {
      signal.throwIfAborted();
      if (!(cause instanceof ApiError) || cause.status !== 429 || !cause.retryAfter || attempts >= 3) throw cause;
      for (let remaining = cause.retryAfter; remaining > 0; remaining--) {
        waiting(remaining);
        await new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(() => {
            signal.removeEventListener("abort", abort);
            resolve();
          }, 1000);
          function abort() {
            window.clearTimeout(timer);
            reject(signal.reason);
          }
          signal.addEventListener("abort", abort, { once: true });
        });
        signal.throwIfAborted();
      }
      waiting(0);
    }
  }
}
