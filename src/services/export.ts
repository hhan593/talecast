import { resolveIdempotent, type Command } from '@/domain/commands';
import type { ChapterExporter, GenerationStore, ReceiptStore } from '@/domain/ports';
import { errError, ok, type Result } from '@/domain/result';
import type { GenerationJobRecord } from '@/domain/types';

/**
 * 章节音频导出（docs/design/2026-11-18-v0.2.0-spec.md F-3）：
 * 仅 done 段参与拼接；段序即播放序；导出文件按 chapterId 落目录（幂等复用）。
 */
export interface ExportDeps {
  generationStore: GenerationStore;
  exporter: ChapterExporter;
  receiptStore: ReceiptStore;
  cacheDirUri: string;
  /** 可选：当前绑定下的 inputHash，避免换音色后静默导出旧音色音频 */
  generationService?: {
    resolveChapterInputHash(projectId: string, chapterId: string): Promise<string | null>;
  };
}

export interface ExportChapterCommand extends Command {
  projectId: string;
  chapterId: string;
}

export function createExportService(deps: ExportDeps) {
  async function doneSegmentPaths(projectId: string, chapterId: string): Promise<string[] | null> {
    const currentInputHash = deps.generationService
      ? await deps.generationService.resolveChapterInputHash(projectId, chapterId)
      : null;
    const jobs = await deps.generationStore.listJobsByChapter(projectId, chapterId);
    const scoped = currentInputHash ? jobs.filter((job) => job.inputHash === currentInputHash) : jobs;
    const doneJob = scoped
      .filter((job) => job.status === 'done')
      .reduce<GenerationJobRecord | null>(
        (latest, job) => (latest === null || job.updatedAt > latest.updatedAt ? job : latest),
        null,
      );
    if (!doneJob) return null;
    const segments = (await deps.generationStore.listSegments(doneJob.id)).filter(
      (segment) => segment.status === 'done' && segment.filePath !== null,
    );
    if (segments.length === 0) return null;
    return segments.map((segment) => segment.filePath!);
  }

  return {
    async exportChapter(
      command: ExportChapterCommand,
    ): Promise<Result<{ uri: string; segmentCount: number }>> {
      const receipt = await deps.receiptStore.get<{ uri: string; segmentCount: number }>(command.commandId);
      return resolveIdempotent(receipt, async () => {
        const paths = await doneSegmentPaths(command.projectId, command.chapterId);
        if (paths === null) return errError('noDoneAudio');
        const base = deps.cacheDirUri.endsWith('/') ? deps.cacheDirUri : `${deps.cacheDirUri}/`;
        const outputPath = `${base}${command.projectId}-${command.chapterId}.mp3`;
        try {
          await deps.exporter.concatToFile(paths, outputPath);
        } catch (error) {
          return errError('exportFailed', { reason: error instanceof Error ? error.message : String(error) });
        }
        const result = { uri: outputPath, segmentCount: paths.length };
        await deps.receiptStore.put({
          commandId: command.commandId,
          result: ok(result),
          createdAt: Date.now(),
        });
        return ok(result);
      });
    },

    async share(uri: string): Promise<Result<null>> {
      try {
        await deps.exporter.share(uri);
        return ok(null);
      } catch (error) {
        return errError('shareFailed', { reason: error instanceof Error ? error.message : String(error) });
      }
    },
  };
}

export type ExportService = ReturnType<typeof createExportService>;
