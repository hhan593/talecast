import { useCallback, useRef, useState } from 'react';

import { useServices } from '@/container';
import { createRequestGuard } from '@/domain/request-guard';
import { errorMessage } from '@/domain/result';
import type { BookSearchResult } from '@/services/search';

/** 全文搜索数据入口（R3） */
export function useBookSearch(projectId: string) {
  const services = useServices();
  const [results, setResults] = useState<BookSearchResult[] | null>(null);
  /** issue #260：命中超过上限被截断 → UI 提示「还有更多」（与 results 同生同灭） */
  const [truncated, setTruncated] = useState(false);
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
          setTruncated(false);
          return;
        }
        setResults(result.value.hits);
        setTruncated(result.value.truncated);
      } catch (error) {
        // issue #290：服务层意外抛出时也要落错误态，不能只靠 finally 复位 busy（会泄漏未处理拒绝）
        if (guardRef.current.isCurrent(token)) {
          setError(errorMessage(error));
          setResults(null);
          setTruncated(false);
        }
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
    setTruncated(false);
    setError(null);
    setSearchedQuery('');
    setBusy(false);
  }, []);

  return { results, truncated, searchedQuery, busy, error, search, clear };
}
