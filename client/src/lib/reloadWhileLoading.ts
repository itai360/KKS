import { useEffect, useRef } from 'react';

/**
 * While a big Google calendar is still on its way (the server reads it in the background), ask again
 * every few seconds - for up to two minutes. `data` is what was last fetched: each answer that is still
 * loading sets the next ask.
 */
export function useReloadWhileLoading(loading: boolean, reload: () => Promise<void>, data: unknown): void {
  const tries = useRef(0);
  const again = useRef(reload);
  again.current = reload;
  useEffect(() => {
    if (!loading) {
      tries.current = 0;
      return;
    }
    if (tries.current >= 30) return;
    const t = setTimeout(() => {
      tries.current++;
      void again.current();
    }, 4000);
    return () => clearTimeout(t);
  }, [loading, data]);
}
