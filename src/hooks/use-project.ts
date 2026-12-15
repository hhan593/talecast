import { useCallback, useEffect, useRef, useState } from 'react';

import { useServices } from '@/container';
import type { Project } from '@/domain/types';

/** 书籍详情加载：notFound = 未加载到且已完成加载（外壳收口空状态用） */
export function useProject(id: string) {
  const services = useServices();
  const [loading, setLoading] = useState(true);
  const [project, setProject] = useState<Project | null>(null);
  const requestRef = useRef(0);

  const refresh = useCallback(async (): Promise<Project | null> => {
    const request = ++requestRef.current;
    try {
      const found = await services.projects.getProject(id);
      if (request !== requestRef.current) return null;
      setProject(found);
      setLoading(false);
      return found;
    } catch {
      if (request === requestRef.current) setLoading(false);
      return null;
    }
  }, [id, services]);

  /** 写命令已返回最新 Project 时直接落 state，省一次读且阻断在途旧 refresh 覆盖 */
  const apply = useCallback((next: Project) => {
    requestRef.current += 1;
    setProject(next);
    setLoading(false);
  }, []);

  useEffect(() => {
    requestRef.current += 1;
    setLoading(true);
    setProject(null);
    void refresh();
  }, [refresh]);

  return { project, loading, notFound: !loading && project === null, refresh, apply };
}
