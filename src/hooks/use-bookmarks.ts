import { useCallback, useEffect, useState } from 'react';

import { useServices } from '@/container';
import type { BookmarkRecord } from '@/domain/types';

/** 书签数据入口（R3）：列表/添加/删除 */
export function useBookmarks(projectId: string) {
  const services = useServices();
  const [bookmarks, setBookmarks] = useState<BookmarkRecord[]>([]);

  const refresh = useCallback(async () => {
    setBookmarks(await services.bookmarks.listBookmarks(projectId));
  }, [projectId, services]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const add = useCallback(
    async (chapterId: string, charOffset: number, excerpt: string) => {
      // issue #208：返回服务结果（added / exists），调用方据此给反馈，不再静默丢弃
      const result = await services.bookmarks.addBookmark({
        commandId: services.newCommandId(),
        projectId,
        chapterId,
        charOffset,
        excerpt,
      });
      await refresh();
      return result;
    },
    [projectId, refresh, services],
  );

  const remove = useCallback(
    async (bookmarkId: string) => {
      // issue #288：removeBookmark 的 Result 此前被丢弃——失败时保留列表并透给调用方 toast
      const result = await services.bookmarks.removeBookmark(bookmarkId);
      if (!result.ok) return result;
      await refresh();
      return result;
    },
    [refresh, services],
  );

  return { bookmarks, refresh, add, remove };
}
