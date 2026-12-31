import { useCallback, useEffect, useState } from 'react';

import { useServices } from '@/container';
import type { AnnotationRecord } from '@/domain/annotations';


/** 划线与笔记数据入口（v0.12.0）：列表/添加/删除/笔记编辑（失败经 Result 透出，issue #33） */
export function useAnnotations(projectId: string) {
  const services = useServices();
  const [annotations, setAnnotations] = useState<AnnotationRecord[]>([]);

  const refresh = useCallback(async () => {
    setAnnotations(await services.annotations.listAnnotations(projectId));
  }, [projectId, services]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const add = useCallback(
    async (chapterId: string, startOffset: number, endOffset: number, note: string) => {
      const result = await services.annotations.addAnnotation({
        commandId: services.newCommandId(),
        projectId,
        chapterId,
        startOffset,
        endOffset,
        note,
      });
      if (!result.ok) return result;
      await refresh();
      return result;
    },
    [projectId, refresh, services],
  );

  const remove = useCallback(
    async (annotationId: string) => {
      // issue #288：removeAnnotation 现返回 Result——失败不刷新（保留列表现状）并透给调用方
      const result = await services.annotations.removeAnnotation(annotationId);
      if (!result.ok) return result;
      await refresh();
      return result;
    },
    [refresh, services],
  );

  const setNote = useCallback(
    async (annotationId: string, note: string) => {
      // issue #252：返回值必须透给调用方——否则超长/落库失败时静默丢弃（与 #33 的 add 同源）
      const result = await services.annotations.setNote(annotationId, note);
      if (!result.ok) return result;
      await refresh();
      return result;
    },
    [refresh, services],
  );

  return { annotations, refresh, add, remove, setNote };
}
