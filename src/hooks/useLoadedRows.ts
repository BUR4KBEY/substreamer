import { useEffect, useState } from 'react';

/**
 * Rows from an async read that re-runs whenever `key` changes. `loading` is true until
 * the read for the current `key` lands; the previous rows stay on screen meanwhile, so
 * the list views (which only spin over an EMPTY list) never flash while typing. A
 * superseded read is dropped.
 */
export function useLoadedRows<R>(
  load: () => Promise<R[]>,
  key: string,
): { rows: R[]; loading: boolean } {
  const [loaded, setLoaded] = useState<{ key: string; rows: R[] } | null>(null);
  useEffect(() => {
    let alive = true;
    void load().then((rows) => {
      if (alive) setLoaded({ key, rows });
    });
    return () => {
      alive = false;
    };
    // `key` names everything `load` reads; `load` itself is rebuilt per render.
  }, [key]);
  return { rows: loaded?.rows ?? EMPTY, loading: loaded?.key !== key };
}

const EMPTY: never[] = [];
