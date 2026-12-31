import { useCallback, useState } from 'react';

import { useServices } from '@/container';
import { errorMessage } from '@/domain/result';
import type { Project } from '@/domain/types';

export function useProjects() {
  const services = useServices();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setProjects(await services.projects.listProjects());
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [services]);

  // 挂载加载交给页面的 useFocusEffect（issue #236）：书架是 Tab 页、不会卸载重挂，
  // 聚焦即回读才能拿到书详情里改过的列表；若这里再挂一次会首次双读。

  const createProject = useCallback(
    async (title: string) => {
      const result = await services.projects.createProject({
        commandId: services.newCommandId(),
        title,
      });
      if (!result.ok) {
        setError(result.error.message);
        return result; // issue #254：失败不刷新——refresh 成功路径会 setError(null) 擦掉错误
      }
      setError(null);
      await refresh();
      return result;
    },
    [refresh, services],
  );

  const deleteProject = useCallback(
    async (projectId: string) => {
      const result = await services.projects.deleteProject({ projectId });
      if (!result.ok) {
        setError(result.error.message);
        return result; // issue #254：失败不刷新（同 createProject）
      }
      setError(null);
      await refresh();
      return result;
    },
    [refresh, services],
  );


  const updateTags = useCallback(
    async (projectId: string, tags: string[]) => {
      const result = await services.projects.updateTags(projectId, tags);
      if (!result.ok) {
        setError(result.error.message);
        return result;
      }
      setError(null);
      await refresh();
      return result;
    },
    [refresh, services],
  );
  return { projects, error, refresh, createProject, deleteProject, updateTags };
}
