import { useCallback, useState } from 'react';

import { useServices } from '@/container';
import type { BookSearchResult } from '@/services/search';

/** 全文搜索数据入口（R3） */
export function useBookSearch(projectId: string) {
  const services = useServices();
  const [results, setResults] = useState<BookSearchResult[] | null>(null);
  /** 产生当前 results 的查询词（issue #216）：点击高亮长度/空态文案用它，而不是输入框现值 */
  const [searchedQuery, setSearchedQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = useCallback(
    async (query: string) => {
      const trimmed = query.trim();
      if (trimmed.length === 0) return;
      setBusy(true);
      setError(null);
      try {
        const result = await services.search.searchBook(projectId, trimmed);
        setSearchedQuery(trimmed);
        if (!result.ok) {
          setError(result.error.message);
          setResults(null);
          return;
        }
        setResults(result.value);
      } finally {
        setBusy(false);
      }
    },
    [projectId, services],
  );

  const clear = useCallback(() => {
    setResults(null);
    setError(null);
    setSearchedQuery('');
  }, []);

  return { results, searchedQuery, busy, error, search, clear };
}
