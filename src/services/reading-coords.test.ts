import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { assertAnnotationSpan } from '@/domain/annotations';
import { createImportService } from './import';
import { createChapterEditService } from './chapter-edits';
import { createReadingService } from './reading';
import { createProjectsService } from './projects';
import { createLibraryQueryService } from './library-query';
import { createSplitReviewService } from './split-review';
import { FakeSettingsRepository } from './fakes/settings';
import {
  FakeFilePicker,
  FakeLibraryRepository,
  FakeProjectRepository,
  FakeReceiptStore,
  FakeReadingStateRepository,
  FakeSourceFileStore,
  FakeSplitProposalRepository,
  textToBytes,
} from './fakes';

/**
 * issue #200 回归：第 2 章及以后，getChapterText 下发的 offsetMap 必须是
 * 「全书偏移 ↔ 原文偏移」映射（此前是章内局部映射，第 2 章起长按/书签/续读全错位）。
 */
const SAMPLE_NOVEL_PATH = join(__dirname, '..', '..', 'tests', 'fixtures', 'sample-novel.txt');

async function setupWithRules(rules: { find: string; replace: string; isRegex?: boolean }[] | null) {
  const text = await readFile(SAMPLE_NOVEL_PATH, 'utf-8');
  const project = { id: 'p1', title: '示例工程', description: '', tags: [], revision: 0, createdAt: 1, updatedAt: 1 };
  const projects = new FakeProjectRepository([project]);
  const library = new FakeLibraryRepository([project]);
  const receipts = new FakeReceiptStore();
  const files = new FakeSourceFileStore();
  const proposals = new FakeSplitProposalRepository();
  const readingStates = new FakeReadingStateRepository();
  const settings = new FakeSettingsRepository();
  if (rules !== null) settings.map.set('replacement-rules', JSON.stringify(rules));
  const libraryQuery = createLibraryQueryService({
    libraryRepository: library,
    splitProposalRepository: proposals,
    sourceFileStore: files,
  });
  return {
    text,
    library,
    settings,
    libraryQuery,
    importService: createImportService({ filePicker: new FakeFilePicker(null), libraryRepository: library, sourceFileStore: files, receiptStore: receipts }),
    splitReview: createSplitReviewService({ projectRepository: projects, libraryRepository: library, splitProposalRepository: proposals, sourceFileStore: files, receiptStore: receipts }),
    chapterEdits: createChapterEditService({ projectRepository: projects, libraryRepository: library, receiptStore: receipts }),
    reading: createReadingService({ readingStateRepository: readingStates, libraryQuery, settingsRepository: settings }),
    projectsService: createProjectsService({ projectRepository: projects, receiptStore: receipts }),
  };
}

describe('issue #200：章节正文的偏移映射覆盖全书坐标', () => {
  it('第 2 章起：长按划线的全书偏移经 toSource 后仍是原书偏移且通过校验', async () => {
    const s = await setupWithRules(null);
    await s.importService.importSource({
      commandId: 'c1',
      projectId: 'p1',
      fileName: 'sample-novel.txt',
      bytes: textToBytes(s.text),
    });
    const chapters = await s.library.listChapters('p1');
    expect(chapters.length).toBeGreaterThan(1);
    // 逐章检查（第 1 章为 startOffset=0 的对照组）
    for (const chapter of chapters) {
      const result = await s.reading.getChapterText('p1', chapter.id);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const { chapterText, offsetMap } = result.value;
      const start = chapter.startOffset + 10;
      const end = start + 5;
      expect(offsetMap.text).toBe(chapterText);
      // 无净化规则时全书偏移应恒等往返
      expect(offsetMap.toSource(start)).toBe(start);
      expect(offsetMap.toDisplay(start)).toBe(start);
      // 划线校验用章节全书偏移
      expect(assertAnnotationSpan(offsetMap.toSource(start), offsetMap.toSource(end), chapter.endOffset)).toBeNull();
      // 复制切片（章内局部）不越界
      const localStart = start - chapter.startOffset;
      expect(chapterText.slice(localStart, localStart + 5).length).toBeGreaterThan(0);
    }
  });

  it('启用净化规则：删除区折回后仍在全书区间内', async () => {
    const s = await setupWithRules([{ find: '广告', replace: '' }]);
    await s.importService.importSource({
      commandId: 'c2',
      projectId: 'p1',
      fileName: 'sample-novel.txt',
      bytes: textToBytes(s.text),
    });
    const chapters = await s.library.listChapters('p1');
    const chapter = chapters[chapters.length - 1];
    const result = await s.reading.getChapterText('p1', chapter.id);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { chapterText, offsetMap } = result.value;
    // 全书末位 → 章内末位（不再被钳到章内长度）
    expect(offsetMap.toSource(chapter.endOffset)).toBe(chapter.endOffset);
    expect(offsetMap.toDisplay(chapter.startOffset)).toBe(chapter.startOffset);
    const mid = chapter.startOffset + 5;
    const roundTrip = offsetMap.toDisplay(offsetMap.toSource(mid));
    expect(Number.isInteger(roundTrip)).toBe(true);
    expect(chapterText.length).toBeGreaterThan(0);
  });
});
