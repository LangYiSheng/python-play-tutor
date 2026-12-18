import { ref, shallowRef, watch } from "vue";
import { api } from "../../shared/api";

export function useCreationPage<T extends { page: number }>(
  url: string,
  filters: () => Record<string, string>,
  initial: T,
  enabled: () => boolean = () => true,
) {
  const result = shallowRef<T>(initial);
  const page = ref(1),
    error = ref(""),
    busy = ref(true),
    refresh = ref(0);
  const parameters = () => new URLSearchParams(filters()).toString();
  watch(
    parameters,
    () => {
      page.value = 1;
    },
    { flush: "sync" },
  );
  watch(
    [parameters, page, refresh, enabled],
    ([params, current], old, cleanup) => {
      if (!enabled()) return;
      const controller = new AbortController();
      busy.value = true;
      error.value = "";
      const timer = window.setTimeout(
        async () => {
          try {
            const data = await api.get<T>(url + "?" + params + "&page=" + current, controller.signal);
            if (!controller.signal.aborted) {
              result.value = data;
              page.value = data.page;
            }
          } catch (e) {
            if (!controller.signal.aborted) error.value = String(e);
          } finally {
            if (!controller.signal.aborted) busy.value = false;
          }
        },
        old?.length && params !== old[0] ? 180 : 0,
      );
      cleanup(() => {
        clearTimeout(timer);
        controller.abort();
      });
    },
    { immediate: true },
  );
  return {
    result,
    page,
    error,
    busy,
    reload: () => {
      refresh.value++;
    },
  };
}
