/**
 * 语速/音量档位（issue #250）：角色页与角色详情页各自写了一份裸
 * JSON.parse 读 providerParamsJson，脏值直接抛异常白屏，且两份映射重复。
 * 这里统一为纯函数：安全解析 + 合法档位校验 + 文案键映射。
 */
import type { StringKey } from '@/i18n';

import { parseProsodyJson } from './jobs';

/** 合法档位（与角色页 ActionSheet 的三档一致） */
export const PROSODY_LEVELS = ['-20%', '+0%', '+20%'] as const;
export type ProsodyLevel = (typeof PROSODY_LEVELS)[number];
export type ProsodyKind = 'rate' | 'volume';

/** 缺省/非法档位一律按标准档展示 */
export const DEFAULT_PROSODY_LEVEL: ProsodyLevel = '+0%';

const RATE_LABEL_KEYS: Record<ProsodyLevel, StringKey> = {
  '-20%': 'characters.rateSlow',
  '+0%': 'characters.rateNormal',
  '+20%': 'characters.rateFast',
};

const VOLUME_LABEL_KEYS: Record<ProsodyLevel, StringKey> = {
  '-20%': 'characters.volumeSoft',
  '+0%': 'characters.volumeNormal',
  '+20%': 'characters.volumeLoud',
};

/**
 * 从 providerParamsJson 安全取出档位：坏 JSON / 非字符串 / 未知百分比都回落默认档。
 * parseProsodyJson 已 try/catch 并返回 {}，这里只做档位白名单校验。
 */
export function prosodyLevel(json: string, kind: ProsodyKind): ProsodyLevel {
  const value = parseProsodyJson(json)[kind];
  return typeof value === 'string' && (PROSODY_LEVELS as readonly string[]).includes(value)
    ? (value as ProsodyLevel)
    : DEFAULT_PROSODY_LEVEL;
}

/** 档位 → 本地化文案（页面传 useI18n 的 t） */
export function prosodyLabel(
  level: ProsodyLevel,
  kind: ProsodyKind,
  t: (key: StringKey) => string,
): string {
  return t((kind === 'rate' ? RATE_LABEL_KEYS : VOLUME_LABEL_KEYS)[level]);
}

/** providerParamsJson → 当前档位的本地化文案（语义等同旧 rateLabel/volumeLabel） */
export function prosodyLabelFromJson(
  json: string,
  kind: ProsodyKind,
  t: (key: StringKey) => string,
): string {
  return prosodyLabel(prosodyLevel(json, kind), kind, t);
}
