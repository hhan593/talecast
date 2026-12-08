import { describe, expect, it } from 'vitest';

import type { GenerationJobRecord, GenerationSegmentRecord } from '@/domain/types';

import { createExportService } from './export';
import { FakeGenerationStore, FakeReceiptStore } from './fakes';

const makeJob = (overrides: Partial<GenerationJobRecord> = {}): GenerationJobRecord => ({
  id: 'job-old',
  projectId: 'p1',
  chapterId: 'ch1',
  status: 'done',
  provider: 'edge',
  inputHash: 'old',
  voiceId: 'voice-old',
  bindingRevision: 1,
  totalSegments: 1,
  progress: 1,
  error: null,
  createdAt: 1,
  updatedAt: 1,
  ...overrides,
});

const makeSegment = (overrides: Partial<GenerationSegmentRecord> = {}): GenerationSegmentRecord => ({
  id: 'seg-1',
  jobId: 'job-old',
  ordinal: 0,
  text: '正文',
  textHash: 'hash-1',
  status: 'done',
  filePath: 'old.mp3',
  error: null,
  updatedAt: 1,
  voiceId: null,
  providerParamsJson: null,
  startOffset: 0,
  endOffset: 2,
  ...overrides,
});

async function setup(options: {
  currentHash: string | null;
  jobs: GenerationJobRecord[];
  segments: Record<string, GenerationSegmentRecord[]>;
}) {
  const generationStore = new FakeGenerationStore();
  for (const job of options.jobs) {
    await generationStore.createJob(job, options.segments[job.id] ?? []);
  }
  const calls: Array<{ paths: string[]; outputPath: string }> = [];
  const service = createExportService({
    generationStore,
    receiptStore: new FakeReceiptStore(),
    exporter: {
      concatToFile: async (paths, outputPath) => {
        calls.push({ paths, outputPath });
        return outputPath;
      },
      share: async () => undefined,
    },
    cacheDirUri: 'file:///data/exports/',
    generationService: { resolveChapterInputHash: async () => options.currentHash },
  });
  return { service, calls };
}

describe('章节 MP3 导出（A1）', () => {
  it('选择当前 inputHash 的最新 done 任务，输出路径不重复 exports/', async () => {
    const oldJob = makeJob({ id: 'job-old', inputHash: 'old', updatedAt: 10 });
    const newJob = makeJob({ id: 'job-new', inputHash: 'new', updatedAt: 20 });
    const s = await setup({
      currentHash: 'new',
      jobs: [oldJob, newJob],
      segments: {
        'job-old': [makeSegment({ id: 'seg-old', jobId: 'job-old', filePath: 'old.mp3' })],
        'job-new': [makeSegment({ id: 'seg-new', jobId: 'job-new', filePath: 'new.mp3' })],
      },
    });

    const result = await s.service.exportChapter({ commandId: 'cmd-1', projectId: 'p1', chapterId: 'ch1' });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.segmentCount).toBe(1);
    expect(result.value.uri).toBe('file:///data/exports/p1-ch1.mp3');
    expect(s.calls).toEqual([{ paths: ['new.mp3'], outputPath: 'file:///data/exports/p1-ch1.mp3' }]);
  });

  it('当前音色没有 done 任务时拒绝导出，不回退旧音色', async () => {
    const oldJob = makeJob({ id: 'job-old', inputHash: 'old' });
    const s = await setup({
      currentHash: 'new',
      jobs: [oldJob],
      segments: { 'job-old': [makeSegment({ jobId: 'job-old' })] },
    });

    const result = await s.service.exportChapter({ commandId: 'cmd-2', projectId: 'p1', chapterId: 'ch1' });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('invalid');
    expect(s.calls).toHaveLength(0);
  });
});
