import { useCallback, useEffect, useRef, useState } from 'react';

import { useServices } from '@/container';
import { errorMessage } from '@/domain/result';
import type { Project } from '@/domain/types';

/** 书籍详情加载：notFound = 确认查无此书（读取异常走 error，不误报不存在） */
export function useProject(id: string) {
  const services = useServices();
  const [loading, setLoading] = useState(true);
  const [project, setProject] = useState<Project | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef(0);

  const refresh = useCallback(async (): Promise<Project | null> => {
    const request = ++requestRef.current;
    try {
      const found = await services.projects.getProject(id);
      if (request !== requestRef.current) return null;
      setProject(found);
      setError(null);
      setLoading(false);
      return found;
    } catch (e) {
      // issue #312：读取异常要如实提示，不能被 notFound 吞成「书籍不存在」
      if (request === requestRef.current) {
        setError(errorMessage(e));
        setLoading(false);
      }
      return null;
    }
  }, [id, services]);

  /** 写命令已返回最新 Project 时直接落 state，省一次读且阻断在途旧 refresh 覆盖 */
  const apply = useCallback((next: Project) => {
    requestRef.current += 1;
    setProject(next);
    setError(null);
    setLoading(false);
  }, []);

  useEffect(() => {
    requestRef.current += 1;
    setLoading(true);
    setProject(null);
    setError(null);
    void refresh();
  }, [refresh]);

  return { project, loading, notFound: !loading && project === null && error === null, error, refresh, apply };
}
