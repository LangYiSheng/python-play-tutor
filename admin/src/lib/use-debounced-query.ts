import { useCallback, useEffect, useRef, useState } from "react";

export function useDebouncedQuery(
  value: string,
  options?: { delay?: number; scopeKey?: string | number },
): {
  committed: string;
  flush: (nextValue?: string) => void;
  compositionProps: {
    onCompositionStart: () => void;
    onCompositionEnd: (event: { currentTarget: { value: string } }) => void;
  };
} {
  const delay = options?.delay ?? 250;
  const scopeKey = options?.scopeKey;
  const [committed, setCommitted] = useState(value);
  const [prevScopeKey, setPrevScopeKey] = useState(scopeKey);
  const [prevValue, setPrevValue] = useState(value);

  const valueRef = useRef(value);
  valueRef.current = value;
  const composingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  let effectiveCommitted = committed;
  if (prevScopeKey !== scopeKey) {
    setPrevScopeKey(scopeKey);
    setPrevValue(value);
    composingRef.current = false;
    if (committed !== value) {
      setCommitted(value);
    }
    effectiveCommitted = value;
  } else if (prevValue !== value) {
    setPrevValue(value);
    if (!composingRef.current && value === "" && committed !== "") {
      setCommitted("");
      effectiveCommitted = "";
    }
  }

  useEffect(() => {
    composingRef.current = false;
    clearTimer();
  }, [scopeKey, clearTimer]);

  useEffect(() => {
    if (composingRef.current) return;
    if (value === "") {
      clearTimer();
      setCommitted((prev) => (prev === "" ? prev : ""));
      return;
    }
    clearTimer();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setCommitted((prev) => (prev === value ? prev : value));
    }, delay);
    return clearTimer;
  }, [value, delay, scopeKey, clearTimer]);

  useEffect(() => clearTimer, [clearTimer]);

  const flush = useCallback(
    (nextValue?: string) => {
      composingRef.current = false;
      clearTimer();
      const target = nextValue !== undefined ? nextValue : valueRef.current;
      valueRef.current = target;
      setCommitted((prev) => (prev === target ? prev : target));
    },
    [clearTimer],
  );

  const onCompositionStart = useCallback(() => {
    composingRef.current = true;
    clearTimer();
  }, [clearTimer]);

  const onCompositionEnd = useCallback(
    (event: { currentTarget: { value: string } }) => {
      composingRef.current = false;
      clearTimer();
      const next = event.currentTarget.value;
      valueRef.current = next;
      if (next === "") {
        setCommitted((prev) => (prev === "" ? prev : ""));
        return;
      }
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setCommitted((prev) => (prev === next ? prev : next));
      }, delay);
    },
    [delay, clearTimer],
  );

  return {
    committed: effectiveCommitted,
    flush,
    compositionProps: {
      onCompositionStart,
      onCompositionEnd,
    },
  };
}
