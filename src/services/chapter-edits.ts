import { resolveIdempotent, type Command } from '@/domain/commands';
import { CommandFailure } from '@/domain/errors';
import type { ChapterEditKind, LibraryRepository, ProjectRepository , ReceiptStore } from '@/domain/ports';
import { errError, errorMessage, ok, type Result } from '@/domain/result';
import type { Chapter, Project } from '@/domain/types';


export interface ChapterEditDeps {
  projectRepository: ProjectRepository;
  libraryRepository: LibraryRepository;
  receiptStore: ReceiptStore;
}

export interface RenameChapterCommand extends Omit<Command, 'expectedRevision'> {
  projectId: string;
  chapterId: string;
  newTitle: string;
  expectedRevision: number;
}

export interface MoveBoundaryCommand extends Omit<Command, 'expectedRevision'> {
  projectId: string;
  chapterId: string;
  /** 该章新的 endOffset；必须落在 (startOffset, 下一章 startOffset) 内 */
  newEndOffset: number;
  expectedRevision: number;
}

export interface SplitChapterCommand extends Omit<Command, 'expectedRevision'> {
  projectId: string;
  chapterId: string;
  /** 切分点：新章从该字符偏移开始，必须落在章内且不贴边 */
  splitAtOffset: number;
  expectedRevision: number;
}

export interface DeleteChapterCommand extends Omit<Command, 'expectedRevision'> {
  projectId: string;
  chapterId: string;
  expectedRevision: number;
}

type EditResult = { chapters: Chapter[]; project: Project };

function runEdit<T extends Command & { projectId: string; chapterId: string }>(
  deps: ChapterEditDeps,
  command: T,
  kind: ChapterEditKind['kind'],
  payload: Record<string, unknown>,
  mutate: (chapters: Chapter[]) => Chapter[],
): Promise<Result<EditResult>> {
  return deps.receiptStore.get<EditResult>(command.commandId).then((receipt) =>
    resolveIdempotent(receipt, async () => {
      const project = await deps.projectRepository.get(command.projectId);
      if (!project) return errError('bookMissing');
      if (project.revision !== command.expectedRevision) {
        return errError('revisionConflict');
      }
      try {
        const result = await deps.libraryRepository.mutateChapters(
          command.projectId,
          { kind, chapterId: command.chapterId, payload },
          mutate,
        );
        return ok(result);
      } catch (error) {
        return error instanceof CommandFailure
          ? errError(error.key, error.params)
          : errError('chapterEditFailed', { reason: errorMessage(error) });
      }
    }),
  );
}

function renumber(chapters: Chapter[]): Chapter[] {
  return chapters.map((chapter, index) => ({ ...chapter, ordinal: index }));
}

/** 拆分新章 id：同一章可能被连续拆多次，固定 `${id}-b` 第二次会撞 chapters 主键 */
function uniqueChapterId(chapters: Chapter[], baseId: string): string {
  const ids = new Set(chapters.map((chapter) => chapter.id));
  if (!ids.has(`${baseId}-b`)) return `${baseId}-b`;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${baseId}-b${suffix}`;
    if (!ids.has(candidate)) return candidate;
  }
}

function requireChapter(chapters: Chapter[], chapterId: string): { chapter: Chapter; index: number } {
  const index = chapters.findIndex((c) => c.id === chapterId);
  if (index === -1) throw new CommandFailure('chapterMissing');
  return { chapter: chapters[index], index };
}

export function createChapterEditService(deps: ChapterEditDeps) {
  return {
    renameChapter(command: RenameChapterCommand): Promise<Result<EditResult>> {
      const newTitle = command.newTitle.trim();
      if (newTitle.length === 0 || newTitle.length > 60) {
        return Promise.resolve(errError('titleLength'));
      }
      return runEdit(deps, command, 'rename', { newTitle }, (chapters) => {
        const { chapter, index } = requireChapter(chapters, command.chapterId);
        const next = [...chapters];
        next[index] = { ...chapter, title: newTitle };
        return renumber(next);
      });
    },

    moveBoundary(command: MoveBoundaryCommand): Promise<Result<EditResult>> {
      return runEdit(deps, command, 'boundary', { newEndOffset: command.newEndOffset }, (chapters) => {
        const { chapter, index } = requireChapter(chapters, command.chapterId);
        const nextChapter = chapters[index + 1];
        if (!nextChapter) throw new CommandFailure('editLastChapterFixed');
        if (command.newEndOffset <= chapter.startOffset || command.newEndOffset >= nextChapter.startOffset) {
          throw new CommandFailure('editBoundaryOutOfRange');
        }
        const next = [...chapters];
        next[index] = { ...chapter, endOffset: command.newEndOffset };
        next[index + 1] = { ...nextChapter, startOffset: command.newEndOffset };
        return renumber(next);
      });
    },

    splitChapter(command: SplitChapterCommand): Promise<Result<EditResult>> {
      return runEdit(deps, command, 'split', { splitAtOffset: command.splitAtOffset }, (chapters) => {
        const { chapter, index } = requireChapter(chapters, command.chapterId);
        if (command.splitAtOffset <= chapter.startOffset || command.splitAtOffset >= chapter.endOffset) {
          throw new CommandFailure('editSplitOutOfRange');
        }
        const first: Chapter = { ...chapter, endOffset: command.splitAtOffset };
        const second: Chapter = {
          ...chapter,
          id: uniqueChapterId(chapters, chapter.id),
          title: `${chapter.title}（下）`,
          startOffset: command.splitAtOffset,
          headingLine: null,
        };
        const next = [...chapters];
        next.splice(index, 1, first, second);
        return renumber(next);
      });
    },

    deleteChapter(command: DeleteChapterCommand): Promise<Result<EditResult>> {
      return runEdit(deps, command, 'delete', {}, (chapters) => {
        const { chapter, index } = requireChapter(chapters, command.chapterId);
        if (chapters.length === 1) {
          throw new CommandFailure('editLastChapterRemaining');
        }
        const next = chapters.filter((c) => c.id !== command.chapterId);
        // 删除章节的正文并入相邻章：优先并入前一章，无前章则并入后一章
        if (index > 0) {
          const prev = next[index - 1];
          next[index - 1] = { ...prev, endOffset: chapter.endOffset };
        } else {
          const following = next[0];
          next[0] = { ...following, startOffset: chapter.startOffset };
        }
        return renumber(next);
      });
    },
  };
}

export type ChapterEditService = ReturnType<typeof createChapterEditService>;
