import { describe, expect, it } from 'vitest';

import type { SourceInfo } from '@/domain/types';
import { createSearchService } from './search';
import { FakeLibraryRepository, FakeSourceFileStore } from './fakes';

const source: SourceInfo = {
  id: 's1',
  projectId: 'p1',
  filename: 'n.txt',
  encoding: 'utf-8',
  rawSha256: 'raw',
  textSha256: 'text',
  byteSize: 10,
  createdAt: 1,
};

async function setup(options: { withText?: boolean } = {}) {
  const library = new FakeLibraryRepository([]);
  library.sources.push(source);
  library.chapters.push(
    {
      id: 'ch1',
      projectId: 'p1',
      sourceId: 's1',
      title: '第一章',
      startOffset: 0,
      endOffset: 10,
      volume: 1,
      ordinal: 0,
      headingLine: 0,
    },
    {
      id: 'ch2',
      projectId: 'p1',
      sourceId: 's1',
      title: '第二章',
      startOffset: 10,
      endOffset: 20,
      volume: 1,
      ordinal: 1,
      headingLine: 1,
    },
  );
  const files = new FakeSourceFileStore();
  if (options.withText !== false) {
    await files.writeDecodedText('text', '第一章雨夜灯火渐渐暗了。第二章灯火又亮了。');
  }
  return { service: createSearchService({ libraryRepository: library, sourceFileStore: files }) };
}

describe('全文搜索服务（issue #290）', () => {
  it('命中带章节标题与全书偏移，truncated 透出', async () => {
    const { service } = await setup();
    const result = await service.searchBook('p1', '灯火');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.truncated).toBe(false);
    expect(result.value.hits.length).toBe(2);
    expect(result.value.hits[0]).toMatchObject({ chapterId: 'ch1', chapterTitle: '第一章', charOffset: 5 });
    expect(result.value.hits[1]).toMatchObject({ chapterId: 'ch2', chapterTitle: '第二章' });
  });

  it('源文本缺失抛错收敛为 searchFailed 并带原因，不再拒绝 Promise', async () => {
    const { service } = await setup({ withText: false });
    const result = await service.searchBook('p1', '灯火');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('storage');
    expect(result.error.message).toContain('搜索失败');
    expect(result.error.message).toContain('文本不存在');
  });

  it('无来源 / 空查询保持原有早退错误', async () => {
    const library = new FakeLibraryRepository([]);
    const service = createSearchService({
      libraryRepository: library,
      sourceFileStore: new FakeSourceFileStore(),
    });
    const noSource = await service.searchBook('p1', '灯火');
    expect(noSource.ok).toBe(false);
    if (!noSource.ok) expect(noSource.error.message).toContain('来源');

    const { service: withSource } = await setup();
    const empty = await withSource.searchBook('p1', '   ');
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.error.message).toContain('搜索词');
  });
});
