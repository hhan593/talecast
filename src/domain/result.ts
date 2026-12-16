import { ERRORS, errorText, type ErrorKey } from './errors';

export type CommandErrorCode =
  | 'busy' // 有活动任务占用
  | 'not_found' // 目标不存在
  | 'invalid' // 输入校验不通过
  | 'conflict' // expectedRevision 不匹配
  | 'storage' // 本地存储失败
  | 'network' // 网络/远程服务失败
  | 'unknown';

export interface CommandError {
  code: CommandErrorCode;
  message: string;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: CommandError };

export const ok = <T>(value: T): Result<T> => ({ ok: true, value });

export const err = (code: CommandErrorCode, message: string): Result<never> => ({
  ok: false,
  error: { code, message },
});

/**
 * 错误码化文案（issue #82）：以 errors 表的键创建错误——message 按**当前界面
 * 语言**就地解析（创建即显示，误差可忽略），展示层零改动。
 */
export function errError(key: ErrorKey, params?: Record<string, string>): Result<never> {
  return { ok: false, error: { code: ERRORS[key].code, message: errorText(key, params) } };
}

/** 错误码化文案的**直接取用**（无 Result 包装）：安装阶段事件 / 生成任务 error 列等字段场景 */
export { errorText };

/** 文本模型未配置：网关抛出，服务层据此归为 invalid 而非 network（与提示文案解耦） */
export class LlmNotConfiguredError extends Error {
  constructor(message = errorText('llmNotConfigured')) {
    super(message);
    this.name = 'LlmNotConfiguredError';
  }
}

/** 文本模型调用失败（未配置/请求失败）→ 统一错误码化结果 */
export function llmError(error: unknown): Result<never> {
  return error instanceof LlmNotConfiguredError
    ? errError('llmNotConfigured')
    : errError('llmFailed', { reason: errorMessage(error) });
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
