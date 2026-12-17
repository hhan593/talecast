import { resolveIdempotent, type Command } from '@/domain/commands';
import type { ProjectRepository, ReceiptStore } from '@/domain/ports';
import { errError, errorMessage, ok, type Result } from '@/domain/result';
import type { Project } from '@/domain/types';

/**
 * 书籍相关用例编排（薄层：每用例一函数，依赖经参数注入，可被 in-memory fake 测试）。
 * 事务、幂等回执的推进只发生在 services 层，UI 不直接触碰仓储。
 */

export interface ProjectsServiceDeps {
  projectRepository: ProjectRepository;
  receiptStore: ReceiptStore;
  /** 删除书籍时清理封面文件（可选：Web/测试不注入） */
  coverStore?: {
    remove(projectId: string): Promise<void>;
  };
  /** 删除书籍后回收不再被任何任务段引用的内容寻址音频（可选：Web/测试不注入） */
  audioGc?: {
    listReferencedHashes(): Promise<string[]>;
    pruneUnreferenced(referencedHashes: ReadonlySet<string>): Promise<number>;
  };
}

export interface CreateProjectCommand extends Command {
  title: string;
  description?: string;
}

/** 命令 id 同时作为工程主键：重复提交直接返回旧结果，天然幂等（P0 简化，P1 引入显式 id 生成） */
export function createProjectsService(deps: ProjectsServiceDeps) {
  /** 孤儿音频 GC：删书后与启动恢复都能调用；失败静默返回 0，不影响主流程 */
  async function pruneOrphanAudio(): Promise<number> {
    if (!deps.audioGc) return 0;
    try {
      const referenced = await deps.audioGc.listReferencedHashes();
      return await deps.audioGc.pruneUnreferenced(new Set(referenced));
    } catch {
      return 0;
    }
  }

  return {
    listProjects(): Promise<Project[]> {
      return deps.projectRepository.list();
    },

    getProject(id: string): Promise<Project | null> {
      return deps.projectRepository.get(id);
    },

    async createProject(command: CreateProjectCommand): Promise<Result<Project>> {
      const receipt = await deps.receiptStore.get<Project>(command.commandId);
      return resolveIdempotent(receipt, async () => {
        const title = command.title.trim();
        if (title.length === 0 || title.length > 60) {
          return errError('titleLength');
        }
        try {
          const project = await deps.projectRepository.create({
            id: command.commandId,
            title,
            description: command.description ?? '',
            createdAt: Date.now(),
          });
          await deps.receiptStore.put({
            commandId: command.commandId,
            result: ok(project),
            createdAt: Date.now(),
          });
          return ok(project);
        } catch (error) {
          return errError('projectCreateFailed', { reason: errorMessage(error) });
        }
      });
    },

    /** 书架标签更新（v0.14.0）：全量替换，去重去空 */
    async updateTags(projectId: string, tags: string[]): Promise<Result<Project>> {
      try {
        if (!deps.projectRepository.updateTags) return errError('tagsUnsupported');
        const clean = [...new Set(tags.map((t) => t.trim()).filter((t) => t.length > 0 && t.length <= 12))].slice(0, 8);
        await deps.projectRepository.updateTags(projectId, clean);
        const project = await deps.projectRepository.get(projectId);
        if (!project) return errError('bookMissing');
        return ok(project);
      } catch (error) {
        return errError('projectTagsFailed', { reason: errorMessage(error) });
      }
    },

    /** 删除工程：级联清理工程数据，并按剩余任务段引用回收孤儿音频（见 adapters/files.ts） */
    async deleteProject(command: { projectId: string }): Promise<Result<null>> {
      try {
        const project = await deps.projectRepository.get(command.projectId);
        if (!project) return errError('bookMissing');
        await deps.projectRepository.delete(command.projectId);
        // 数据库删除已提交；文件清理失败不回滚（避免留下删不掉的书），下次启动可再扫
        await deps.coverStore?.remove(command.projectId).catch(() => undefined);
        await pruneOrphanAudio();
        return ok(null);
      } catch (error) {
        return errError('projectDeleteFailed', { reason: errorMessage(error) });
      }
    },

    /** 启动恢复/维护：清理历史删书遗留的孤儿音频，返回删除文件数 */
    pruneOrphanAudio,

  };
}

export type ProjectsService = ReturnType<typeof createProjectsService>;
