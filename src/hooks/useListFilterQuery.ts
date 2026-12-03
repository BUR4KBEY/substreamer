import { useEffect, useState } from 'react';

import { normalize } from '../services/searchMatch';
import { listFilterStore, type ListFilterScope } from '../store/listFilterStore';

const FILTER_DEBOUNCE_MS = 250;

/** The tab's header filter text, debounced so a list re-reads once per pause rather than
 *  per keystroke. Clearing applies at once. '' when the text has nothing to match on. */
export function useListFilterQuery(scope: ListFilterScope): string {
  const raw = listFilterStore((s) => s.query[scope]);
  const [query, setQuery] = useState(raw);
  useEffect(() => {
    if (!normalize(raw)) {
      setQuery('');
      return undefined;
    }
    const timer = setTimeout(() => setQuery(raw), FILTER_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [raw]);
  return normalize(query) ? query : '';
}
