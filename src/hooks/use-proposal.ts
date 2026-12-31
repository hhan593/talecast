import { useCallback, useEffect, useRef, useState } from 'react';

import { useServices } from '@/container';
import { err, errorMessage, errorText } from '@/domain/result';
import { parseChapterDrafts, type ChapterDraft, type ProposalStatus } from '@/domain/split';
import type { SplitProposalRecord } from '@/domain/ports';
import type { Project } from '@/domain/types';

export function useProposal(
  projectId: string,
  proposalId: string,
  revision: number,
  onRevision?: (project: Project) => void,
) {
  const services = useServices();
  const [record, setRecord] = useState<SplitProposalRecord | null>(null);
  const [drafts, setDrafts] = useState<ChapterDraft[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 采用成功后 revision 已推进，撤销不能再拿打开页面时的旧值 */
  const revisionRef = useRef(revision);
  const onRevisionRef = useRef(onRevision);

  useEffect(() => {
    revisionRef.current = revision;
  }, [projectId, revision]);

  useEffect(() => {
    onRevisionRef.current = onRevision;
  }, [onRevision]);

  const reload = useCallback(async () => {
    try {
      const found = await services.libraryQuery.getProposal(proposalId);
      setRecord(found);
      // issue #256：payloadJson 是落库字符串，脏值不再抛异常白屏；解析失败给错误条
      const parsed = found ? parseChapterDrafts(found.payloadJson) : [];
      if (parsed === null) {
        setDrafts([]);
        setError(errorText('proposalCorrupt'));
        return;
      }
      setDrafts(parsed);
    } catch (error) {
      // issue #310：getProposal 仓储抛错时不能从挂载/聚焦的 void reload() 泄漏未处理拒绝
      setError(errorMessage(error));
    }
  }, [proposalId, services]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const syncRevision = useCallback(async () => {
    const project = await services.projects.getProject(projectId);
    if (project) {
      revisionRef.current = project.revision;
      onRevisionRef.current?.(project);
    }
  }, [projectId, services]);

  const adopt = useCallback(async () => {
    setBusy(true);
    try {
      const result = await services.splitReview.adoptProposal({
        commandId: services.newCommandId(),
        projectId,
        proposalId,
        expectedRevision: revisionRef.current,
      });
      if (!result.ok) {
        setError(result.error.message);
        if (result.error.code === 'conflict') await syncRevision();
      } else {
        setError(null);
        await syncRevision();
      }
      await reload();
      return result;
    } catch (error) {
      // issue #292：采用/撤销服务抛错时错误条必须更新，不能从 void 调用点泄漏未处理拒绝
      const message = errorMessage(error);
      setError(message);
      return err('unknown', message);
    } finally {
      setBusy(false);
    }
  }, [projectId, proposalId, reload, services, syncRevision]);

  const undo = useCallback(async () => {
    setBusy(true);
    try {
      const result = await services.splitReview.undoAdopt({
        commandId: services.newCommandId(),
        projectId,
        proposalId,
        expectedRevision: revisionRef.current,
      });
      if (!result.ok) {
        setError(result.error.message);
        if (result.error.code === 'conflict') await syncRevision();
      } else {
        setError(null);
        await syncRevision();
      }
      await reload();
      return result;
    } catch (error) {
      // issue #292：同 adopt
      const message = errorMessage(error);
      setError(message);
      return err('unknown', message);
    } finally {
      setBusy(false);
    }
  }, [projectId, proposalId, reload, services, syncRevision]);

  const status: ProposalStatus | null = record?.status ?? null;
  return { record, drafts, status, busy, error, adopt, undo, reload };
}
