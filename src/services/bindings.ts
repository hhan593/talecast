import { buildProsodyJson, type TtsProsody } from '@/domain/jobs';
import { resolveIdempotent, type Command } from '@/domain/commands';
import type { BindingRepository, CharacterRepository, ReceiptStore, SettingsRepository } from '@/domain/ports';
import { errError, errorMessage, ok, type Result } from '@/domain/result';
import type { BindingRecord, BindingTargetType } from '@/domain/types';

/**
 * 声音绑定（docs/plan.md 4.1.4）：
 * 旁白 / 已确认角色 → 库内音色的显式绑定，幂等回执；绑定修订号参与生成 input_hash。
 * 人工保护：只有用户操作能改绑定（本服务即用户操作入口）；
 * 模型建议（角色抽取）只能创建未确认候选，绝不触碰 confirmed/manual_protected 的绑定。
 */

export interface BindingDeps {
  bindingRepository: BindingRepository;
  characterRepository: CharacterRepository;
  receiptStore: ReceiptStore;
  /** 可选（issue 用户实报「换音色后声音没变」）：绑定写入成功即清该书「已生成」状态点键，
   * 目录行全部退回待生成态，引导用户重新生成——否则旧行仍显示已生成，用户直接听旧音色音频。 */
  settingsRepository?: SettingsRepository;
  /** 可选：绑定变更后通知播放/生成层热切换（取消旧预生成、在播时从当前段切新音色续播） */
  onBindingsChanged?: (projectId: string) => void | Promise<void>;
}

export interface BindVoiceCommand extends Omit<Command, 'expectedRevision'> {
  projectId: string;
  targetType: BindingTargetType;
  targetId: string | null;
  voiceId: string;
  /** 合成参数（语速/音调/音量）：入库 provider_params_json，参与 input_hash */
  providerParams?: TtsProsody;
}

export function createBindingsService(deps: BindingDeps) {
  return {
    async bindVoice(command: BindVoiceCommand): Promise<Result<BindingRecord>> {
      const receipt = await deps.receiptStore.get<BindingRecord>(command.commandId);
      return resolveIdempotent(receipt, async () => {
        if (command.targetType === 'character') {
          if (!command.targetId) return errError('characterTargetMissing');
          const character = await deps.characterRepository.get(command.targetId);
          if (!character) return errError('characterMissing');
          if (!character.confirmed) {
            return errError('characterUnconfirmed');
          }
        }
        try {
          const binding = await deps.bindingRepository.upsert({
            projectId: command.projectId,
            targetType: command.targetType,
            targetId: command.targetId,
            voiceId: command.voiceId,
            providerParamsJson: buildProsodyJson(command.providerParams ?? {}),
          });
          // 绑定（音色/语速/音量）变更后，该书已生成的音频全是旧音色——清「已生成」
          // 状态点键，目录行退回待生成态引导重新生成（用户实报「切换之后声音没有变」：
          // 旧行仍显示已生成 + 预生成窗口铺满旧音色章节，用户直接听自然觉得没变）
          await deps.settingsRepository?.set(`audio-done:${command.projectId}`, '{}');
          void deps.onBindingsChanged?.(command.projectId);
          await deps.receiptStore.put({
            commandId: command.commandId,
            result: ok(binding),
            createdAt: Date.now(),
          });
          return ok(binding);
        } catch (error) {
          return errError('bindingWriteFailed', { reason: errorMessage(error) });
        }
      });
    },

    async listBindings(projectId: string): Promise<BindingRecord[]> {
      return deps.bindingRepository.list(projectId);
    },
  };
}

export type BindingsService = ReturnType<typeof createBindingsService>;
