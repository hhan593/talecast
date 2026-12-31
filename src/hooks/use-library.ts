import { useCallback, useEffect, useRef, useState } from 'react';

import { useServices } from '@/container';
import { errorMessage, err, type Result } from '@/domain/result';
import type { Chapter, Project, SourceInfo } from '@/domain/types';

/**
 * 工作台数据入口（docs/plan.md 4.1）：目录、来源、导入、重新分章、章节编辑。
 * 全部写操作经 services（命令 + 幂等回执 + revision 守卫），UI 只消费 Result。
 */
export function useLibrary(projectId: string, revision: number, onRevision?: (project: Project) => void) {
  const services = useServices();
  const [chapters, setChapters] = useState<Chapter[] | null>(null);
  const [source, setSource] = useState<SourceInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 写命令成功返回的 revision：父组件 setState 回流前，连续第二次操作不能再用旧值 */
  const revisionRef = useRef(revision);
  const onRevisionRef = useRef(onRevision);

  useEffect(() => {
    revisionRef.current = revision;
  }, [projectId, revision]);

  useEffect(() => {
    onRevisionRef.current = onRevision;
  }, [onRevision]);

  const refresh = useCallback(async (options?: { preserveError?: boolean }) => {
    try {
      const [chapterRows, sourceInfo] = await Promise.all([
        services.libraryQuery.listChapters(projectId),
        services.libraryQuery.getSource(projectId),
      ]);
      setChapters(chapterRows);
      setSource(sourceInfo);
      if (!options?.preserveError) setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [projectId, services]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** 写命令成功后回读最新 revision，并同步到父组件，供下一次连续操作使用 */
  const syncRevision = useCallback(async () => {
    const project = await services.projects.getProject(projectId);
    if (project) {
      revisionRef.current = project.revision;
      onRevisionRef.current?.(project);
    }
    return project;
  }, [projectId, services]);

  /** 冲突恢复：回读最新目录与 revision，让用户无需退出页面即可重试 */
  const recover = useCallback(async () => {
    await refresh({ preserveError: true });
    return syncRevision();
  }, [refresh, syncRevision]);

  const run = useCallback(async <T,>(action: () => Promise<Result<T>>): Promise<Result<T>> => {
    setBusy(true);
    try {
      const result = await action();
      if (!result.ok) {
        setError(result.error.message);
        if (result.error.code === 'conflict') await recover();
      } else setError(null);
      return result;
    } catch (error) {
      // issue #292：服务/仓储抛错也要落到 error 条，不能从 void 调用点泄漏未处理拒绝
      const message = errorMessage(error);
      setError(message);
      return err('unknown', message);
    } finally {
      setBusy(false);
    }
  }, [recover]);

  /** 命令包装收口：newCommandId + 可选刷新（M-2） */
  const runCommand = useCallback(
    async <T,>(
      command: (commandId: string, expectedRevision: number) => Promise<Result<T>>,
      options?: { refresh?: boolean },
    ) => {
      try {
        const result = await run(() => command(services.newCommandId(), revisionRef.current));
        if (result.ok) await syncRevision();
        if (result.ok && options?.refresh !== false) await refresh();
        return result;
      } catch (error) {
        // issue #292：写入成功后 syncRevision/refresh 抛错同样要可见，不能拒绝后无人接
        const message = errorMessage(error);
        setError(message);
        return err('unknown', message);
      }
    },
    [refresh, run, services, syncRevision],
  );

  /** 选文件直接导入（issue #63：编码自动识别，不向用户展示格式信息/选项；失败时经 error 提示） */
  const pickImportTxt = useCallback(
    () =>
      run(async () => {
        const imported = await services.import.pickAndImport({
          projectId,
          commandId: services.newCommandId(),
        });
        if (imported.ok && imported.value) {
          await syncRevision();
          await refresh();
        }
        return imported;
      }),
    [projectId, refresh, run, services, syncRevision],
  );

  const resplit = useCallback(
    () =>
      run(async () => {
        const result = await services.splitReview.proposeResplit({
          commandId: services.newCommandId(),
          projectId,
        });
        return result;
      }),
    [projectId, run, services],
  );

  const adopt = useCallback(
    (proposalId: string) =>
      runCommand(
        (commandId, expectedRevision) =>
          services.splitReview.adoptProposal({
            commandId,
            projectId,
            proposalId,
            expectedRevision,
          }),
      ),
    [projectId, runCommand, services],
  );

  const undo = useCallback(
    (proposalId: string) =>
      runCommand(
        (commandId, expectedRevision) =>
          services.splitReview.undoAdopt({
            commandId,
            projectId,
            proposalId,
            expectedRevision,
          }),
      ),
    [projectId, runCommand, services],
  );

  const rename = useCallback(
    (chapterId: string, newTitle: string) =>
      runCommand(
        (commandId, expectedRevision) =>
          services.chapterEdits.renameChapter({
            commandId,
            projectId,
            chapterId,
            newTitle,
            expectedRevision,
          }),
      ),
    [projectId, runCommand, services],
  );

  const splitAt = useCallback(
    (chapterId: string, splitAtOffset: number) =>
      runCommand(
        (commandId, expectedRevision) =>
          services.chapterEdits.splitChapter({
            commandId,
            projectId,
            chapterId,
            splitAtOffset,
            expectedRevision,
          }),
      ),
    [projectId, runCommand, services],
  );

  const moveBoundary = useCallback(
    (chapterId: string, newEndOffset: number) =>
      runCommand(
        (commandId, expectedRevision) =>
          services.chapterEdits.moveBoundary({
            commandId,
            projectId,
            chapterId,
            newEndOffset,
            expectedRevision,
          }),
      ),
    [projectId, runCommand, services],
  );

  const remove = useCallback(
    (chapterId: string) =>
      runCommand(
        (commandId, expectedRevision) =>
          services.chapterEdits.deleteChapter({
            commandId,
            projectId,
            chapterId,
            expectedRevision,
          }),
      ),
    [projectId, runCommand, services],
  );

  return {
    chapters,
    source,
    busy,
    error,
    setError,
    refresh,
    pickImportTxt,
    resplit,
    adopt,
    undo,
    rename,
    splitAt,
    moveBoundary,
    remove,
  };
}
