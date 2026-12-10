import { useEffect, useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { useVisibilityPoll } from "@/lib/use-visibility-poll";

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

// A refresh can retain the same object's snapshot. A changed URL or classroom must
// immediately invalidate the old result, even before the new effect starts.
export function useGraphData<T>(url: string | null, revision: number, poll = 0) {
  const [result, setResult] = useState<{ url: string; data?: T; error?: string }>();

  useEffect(() => {
    if (!url || poll > 0) return;
    const controller = new AbortController();
    api
      .get<T>(url, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setResult({ url, data });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setResult({ url, error: errorMessage(error) });
      });
    return () => controller.abort();
  }, [url, revision, poll]);

  useVisibilityPoll(
    async (signal) => {
      if (!url) return false;
      try {
        const data = await api.get<T>(url, signal);
        if (!signal.aborted) setResult({ url, data });
        return true;
      } catch (error) {
        if (!signal.aborted && !isAbortError(error)) {
          setResult({ url, error: errorMessage(error) });
        }
        throw error;
      }
    },
    {
      enabled: Boolean(url) && poll > 0,
      intervalMs: poll > 0 ? poll : 4000,
      scopeKey: `${url ?? ""}:${revision}`,
    },
  );

  return result?.url === url ? result : undefined;
}
