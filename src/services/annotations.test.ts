import { describe, expect, it } from 'vitest';

import type { AnnotationRepository } from '@/domain/ports';
import { createAnnotationsService } from './annotations';
import {
  FakeAnnotationRepository,
  FakeProjectRepository,
  FakeReceiptStore,
  FakeSourceFileStore } from './fakes';

async function setup(
  share?: (file: { name: string; content: string; mimeType: string }) => Promise<void>,
  annotationRepository: AnnotationRepository = new FakeAnnotationRepository(),
) {
  const project = { id: 'p1', title: '示例书', description: '', tags: [], revision: 0, createdAt: 1, updatedAt: 1 };
  const projects = new FakeProjectRepository([project]);
  const library = {
    listChapters: async () => [
      { id: 'ch1', title: '第一章', startOffset: 0, endOffset: 50, headingLine: 0 },
    ],
    getSource: async () => ({ id: 's1', projectId: 'p1', filename: 'n.txt', rawSha256: 'a', textSha256: 'b', importedAt: 1 }),
    createSourceWithChapters: async () => null,
    replaceChapters: async () => null,
    mutateChapters: async () => null } as never;
  const files = new FakeSourceFileStore();
  const fullText = '第一章\n' + '正文内容若干字。'.repeat(10) + '末尾。';
  await files.writeDecodedText('b', fullText);
  const service = createAnnotationsService({
    annotationRepository,
    libraryRepository: library,
    projectRepository: projects,
    sourceFileStore: files,
    receiptStore: new FakeReceiptStore(),
    share });
  return { service, fullText };
}

describe('v0.12.0 划线与笔记（service）', () => {
  it('添加：区间校验失败拒绝；成功入库', async () => {
    const { service, fullText } = await setup();
    const bad = await service.addAnnotation({
      commandId: 'c1',
      projectId: 'p1',
      chapterId: 'ch1',
      startOffset: 30,
      endOffset: 20 });
    expect(bad.ok).toBe(false);
    const good = await service.addAnnotation({
      commandId: 'c1',
      projectId: 'p1',
      chapterId: 'ch1',
      startOffset: 10,
      endOffset: 30,
      note: '记一笔' });
    expect(good.ok).toBe(true);
    const list = await service.listAnnotations('p1');
    expect(list.length).toBe(1);
    expect(list[0].note).toBe('记一笔');
    void fullText;
  });

  it('幂等：同 commandId 重复提交不重复入库', async () => {
    const { service } = await setup();
    await service.addAnnotation({ commandId: 'c1', projectId: 'p1', chapterId: 'ch1', startOffset: 10, endOffset: 20 });
    await service.addAnnotation({ commandId: 'c1', projectId: 'p1', chapterId: 'ch1', startOffset: 10, endOffset: 20 });
    expect((await service.listAnnotations('p1')).length).toBe(1);
  });

  it('笔记编辑与删除', async () => {
    const { service } = await setup();
    const added = await service.addAnnotation({ commandId: 'c1', projectId: 'p1', chapterId: 'ch1', startOffset: 10, endOffset: 20 });
    if (!added.ok) throw new Error(added.error.message);
    await service.setNote(added.value.annotation.id, '更新后的笔记');
    expect((await service.listAnnotations('p1'))[0].note).toBe('更新后的笔记');
    const removed = await service.removeAnnotation(added.value.annotation.id);
    expect(removed.ok).toBe(true);
    expect((await service.listAnnotations('p1')).length).toBe(0);
  });

  it('删除标注：仓储抛错收敛为 annotationRemoveFailed 并带 reason（issue #288）', async () => {
    class ThrowingRemoveRepository extends FakeAnnotationRepository {
      override async remove(_id: string): Promise<void> {
        throw new Error('database is locked');
      }
    }
    const { service } = await setup(undefined, new ThrowingRemoveRepository());
    const result = await service.removeAnnotation('a1');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('storage');
    expect(result.error.message).toContain('删除标注失败');
    expect(result.error.message).toContain('database is locked');
  });

  it('Markdown 导出：书名来自项目、摘录来自原文', async () => {
    const { service, fullText } = await setup();
    await service.addAnnotation({
      commandId: 'c1',
      projectId: 'p1',
      chapterId: 'ch1',
      startOffset: fullText.indexOf('正文'),
      endOffset: fullText.indexOf('正文') + 6,
      note: '精彩' });
    const result = await service.exportMarkdown('p1');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.count).toBe(1);
    expect(result.value.markdown).toContain('《示例书》');
    expect(result.value.markdown).toContain('## 第一章');
    expect(result.value.markdown).toContain('**笔记**：精彩');
  });

  it('导出并分享：缺 share 给 shareUnsupported（issue #268）', async () => {
    const { service } = await setup();
    const result = await service.exportMarkdownAndShare('p1', '示例书');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('invalid');
    expect(result.error.message).toContain('分享');
  });

  it('导出并分享：share 抛异常收敛为 shareFailed 并带 reason（issue #268）', async () => {
    const { service } = await setup(async () => {
      throw new Error('disk full');
    });
    const result = await service.exportMarkdownAndShare('p1', '示例书');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('storage');
    expect(result.error.message).toContain('disk full');
  });

  it('导出并分享：成功时传 -notes.md 与 text/markdown，文件名截断 20 字（issue #268）', async () => {
    const shared: { name: string; content: string; mimeType: string }[] = [];
    const { service, fullText } = await setup(async (file) => void shared.push(file));
    await service.addAnnotation({
      commandId: 'c1',
      projectId: 'p1',
      chapterId: 'ch1',
      startOffset: fullText.indexOf('正文'),
      endOffset: fullText.indexOf('正文') + 6,
      note: '精彩',
    });
    const result = await service.exportMarkdownAndShare('p1', '一个非常非常长的书名超过二十个字符需要截断处理');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.count).toBe(1);
    expect(shared).toHaveLength(1);
    expect(shared[0].name).toBe('一个非常非常长的书名超过二十个字符需要截-notes.md');
    expect(shared[0].mimeType).toBe('text/markdown');
    expect(shared[0].content).toContain('**笔记**：精彩');
  });
});
