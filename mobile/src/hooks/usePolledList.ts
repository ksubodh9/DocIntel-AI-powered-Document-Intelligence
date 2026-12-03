import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * A list from the API, loaded on focus and re-polled every 5 s while any item
 * is still being worked on server-side (a check analysing, a policy building).
 */
export function usePolledList<T>(fetch: () => Promise<T[]>, isRunning: (item: T) => boolean, errorText: string) {
  const [items, setItems] = useState<T[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);

  const load = useCallback(async () => {
    try {
      const list = await fetch();
      if (mounted.current) {
        setItems(list);
        setError(null);
      }
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : errorText);
    }
  }, [fetch, errorText]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const running = items?.some(isRunning) ?? false;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [running, load]);

  return { items, error, reload: load };
}
