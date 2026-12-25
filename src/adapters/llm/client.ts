import { fetch } from 'expo/fetch';

import { createSseParser } from './parse-sse';
import { LLM_API_KEY_NAME, LLM_ENDPOINT_KEY, LLM_MODEL_KEY } from '@/domain/contracts';
import { CommandFailure } from '@/domain/errors';
import type { KeyStore, LlmGateway, SettingsRepository } from '@/domain/ports';
import { LlmNotConfiguredError } from '@/domain/result';

/**
 * OpenAI 兼容文本模型网关（docs/plan.md 3.1 网络）：流式调用并聚合为完整文本。
 * 端点/模型为非敏感配置走 SQLite settings；密钥只存 SecureStore（KeyStore）。
 */


interface ChatDelta {
  choices?: { delta?: { content?: string } }[];
}

export function createOpenAiCompatibleLlmGateway(deps: {
  keyStore: KeyStore;
  settingsRepository: SettingsRepository;
}): LlmGateway {
  return {
    async complete(input: {
      system: string;
      user: string;
      signal?: AbortSignal;
      onDelta?: (delta: string) => void;
    }): Promise<string> {
      const endpoint = await deps.settingsRepository.get(LLM_ENDPOINT_KEY);
      const model = await deps.settingsRepository.get(LLM_MODEL_KEY);
      const apiKey = await deps.keyStore.get(LLM_API_KEY_NAME);
      if (!endpoint || !model || !apiKey) {
        throw new LlmNotConfiguredError();
      }

      const response = await fetch(`${endpoint.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: input.system },
            { role: 'user', content: input.user },
          ],
          stream: true,
        }),
        signal: input.signal,
      });
      if (!response.ok) {
        throw new CommandFailure('llmHttpFailed', { status: String(response.status) });
      }
      if (!response.body) {
        throw new CommandFailure('llmNoStream');
      }

      let assembled = '';
      const parser = createSseParser((event) => {
        if (event.data === '[DONE]') return;
        try {
          const delta = JSON.parse(event.data) as ChatDelta;
          const content = delta.choices?.[0]?.delta?.content;
          if (typeof content === 'string') {
            assembled += content;
            input.onDelta?.(content);
          }
        } catch {
        }
      });
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parser.push(decoder.decode(value, { stream: true }));
      }
      parser.push(decoder.decode());
      if (assembled.length === 0) throw new CommandFailure('llmEmptyResponse');
      return assembled;
    },
  };
}
