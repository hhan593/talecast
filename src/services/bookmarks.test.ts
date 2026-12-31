import { describe, expect, it } from 'vitest';

import { createBookmarksService } from './bookmarks';
import { FakeBookmarkRepository } from './fakes';

describe('书签服务删除（issue #288）', () => {
  it('删除成功返回 ok 且列表为空', async () => {
    const repository = new FakeBookmarkRepository();
    const service = createBookmarksService({ bookmarkRepository: repository });
    await service.addBookmark({
      commandId: 'c1',
      projectId: 'p1',
      chapterId: 'ch1',
      charOffset: 10,
      excerpt: '摘录',
    });
    const result = await service.removeBookmark('bm-c1');
    expect(result.ok).toBe(true);
    expect(await service.listBookmarks('p1')).toEqual([]);
  });

  it('仓储抛错收敛为 bookmarkRemoveFailed 并带 reason，不再直接拒绝 Promise', async () => {
    class ThrowingRemoveRepository extends FakeBookmarkRepository {
      override async remove(_id: string): Promise<void> {
        throw new Error('disk full');
      }
    }
    const service = createBookmarksService({ bookmarkRepository: new ThrowingRemoveRepository() });
    const result = await service.removeBookmark('bm-c1');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('storage');
    expect(result.error.message).toContain('删除书签失败');
    expect(result.error.message).toContain('disk full');
  });
});
