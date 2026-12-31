import { useCallback, useRef, useState } from 'react';

import { useServices } from '@/container';
import { createRequestGuard } from '@/domain/request-guard';
import type { BookSearchResult } from '@/services/search';

/** 全文搜索数据入口（R3） */
export function useBookSearch(projectId: string) {
  const services = useServices();
  const [results, setResults] = useState<BookSearchResult[] | null>(null);
  /** 产生当前 results 的查询词（issue #216）：点击高亮长度/空态文案用它，而不是输入框现值 */
  const [searchedQuery, setSearchedQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** issue #240：只让最新一次请求落地，旧查询晚回来不覆盖新结果 */
  const guardRef = useRef(createRequestGuard());

  const search = useCallback(
    async (query: string) => {
      const trimmed = query.trim();
      if (trimmed.length === 0) return;
      const token = guardRef.current.next();
      setBusy(true);
      setError(null);
      try {
        const result = await services.search.searchBook(projectId, trimmed);
        if (!guardRef.current.isCurrent(token)) return;
        setSearchedQuery(trimmed);
        if (!result.ok) {
          setError(result.error.message);
          setResults(null);
          return;
        }
        setResults(result.value);
      } finally {
        if (guardRef.current.isCurrent(token)) setBusy(false);
      }
    },
    [projectId, services],
  );

  const clear = useCallback(() => {
    // issue #240：作废在途请求，避免清空后旧结果又被写回来
    guardRef.current.invalidate();
    setResults(null);
    setError(null);
    setSearchedQuery('');
    setBusy(false);
  }, []);

  return { results, searchedQuery, busy, error, search, clear };
}
