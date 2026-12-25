import { LLM_API_KEY_NAME, LLM_ENDPOINT_KEY, LLM_MODEL_KEY } from '@/domain/contracts';
import type { PageTurnStyle } from '@/domain/reader';
import type { KeyStore, RequestLogRepository, SettingsRepository } from '@/domain/ports';

/**
 * 服务连接配置（docs/plan.md 5.3 助手/3.1 密钥）：
 * 端点与模型名是非敏感配置 → SQLite settings；API Key 只存 SecureStore，读回时只报存在性。
 * 请求用量（P4）：tts/llm 成功与失败计数来自 provider_requests。
 */

export interface SettingsDeps {
  settingsRepository: SettingsRepository;
  keyStore: KeyStore;
  requestLogRepository: RequestLogRepository;
}

export interface LlmConfigView {
  endpoint: string | null;
  model: string | null;
  /** 只暴露"是否已设置"，绝不返回密钥内容 */
  hasApiKey: boolean;
}

export function createSettingsService(deps: SettingsDeps) {
  return {
    async getLlmConfig(): Promise<LlmConfigView> {
      const [endpoint, model, apiKey] = await Promise.all([
        deps.settingsRepository.get(LLM_ENDPOINT_KEY),
        deps.settingsRepository.get(LLM_MODEL_KEY),
        deps.keyStore.get(LLM_API_KEY_NAME),
      ]);
      return { endpoint, model, hasApiKey: apiKey !== null };
    },

    async saveLlmConfig(input: { endpoint: string; model: string; apiKey?: string }): Promise<void> {
      await deps.settingsRepository.set(LLM_ENDPOINT_KEY, input.endpoint.trim().replace(/\/$/, ''));
      await deps.settingsRepository.set(LLM_MODEL_KEY, input.model.trim());
      if (input.apiKey !== undefined && input.apiKey.trim().length > 0) {
        await deps.keyStore.set(LLM_API_KEY_NAME, input.apiKey.trim());
      }
    },

    /** 请求用量（P4）：来自 provider_requests 的成功/失败计数 */
    async getUsage(): Promise<{ ttsOk: number; ttsFailed: number; llmOk: number; llmFailed: number }> {
      return deps.requestLogRepository.counts();
    },

    /** 翻页样式偏好（slide 平移 / cover 覆盖 / curl 卷页近似 / vertical 上下 / none 无动画） */
    async getPageTurnStyle(): Promise<PageTurnStyle> {
      const value = await deps.settingsRepository.get('page-turn-style');
      return value === 'cover' || value === 'curl' || value === 'vertical' || value === 'none'
        ? value
        : 'slide';
    },

    async setPageTurnStyle(style: PageTurnStyle): Promise<void> {
      return deps.settingsRepository.set('page-turn-style', style);
    },

    /** 非敏感界面偏好（书架视图、字号等）：随 settings 表持久化 */
    async getSetting(key: string): Promise<string | null> {
      return deps.settingsRepository.get(key);
    },

    async setSetting(key: string, value: string): Promise<void> {
      return deps.settingsRepository.set(key, value);
    },
  };
}

export type SettingsService = ReturnType<typeof createSettingsService>;
