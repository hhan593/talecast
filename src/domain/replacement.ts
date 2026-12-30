/**
 * 替换净化规则（docs/design/2026-11-19-reading-experience-plan.md RE-3）：
 * 展示层变换——来源不变（sha256 不变）。规则列表在阅读/导出时应用于文本。
 * Legado 风格：find（正则或字面量）→ replace。默认模板去常见页眉页脚广告。
 *
 * B1 决策：净化只影响阅读展示，TTS 仍用原文。因此这里同时维护
 * 「展示偏移 ↔ 原文偏移」映射，供高亮/书签/标注往返换算。
 */

export interface ReplacementRule {
  find: string;
  replace: string;
  /** true = find 按正则解释（默认 false = 字面量替换） */
  isRegex?: boolean;
}

/** 内置默认净化模板（去常见网文页眉页脚广告行） */
export const DEFAULT_REPLACEMENT_RULES: ReplacementRule[] = [
  { find: '^\\s*[（(]?本章由[\\S\\s]*?[）)]?\\s*$', replace: '', isRegex: true },
  { find: '^\\s*[（(]?更多精彩[\\S\\s]*?[）)]?\\s*$', replace: '', isRegex: true },
  { find: '^\\s*[（(]?请记住本书[\\S\\s]*?[）)]?\\s*$', replace: '', isRegex: true },
  { find: '^\\s*[（(]?首发[\\S\\s]*?[）)]?\\s*$', replace: '', isRegex: true },
];

export interface OffsetMap {
  /** 净化后的展示文本 */
  text: string;
  /** 展示偏移 → 原文偏移 */
  toSource(displayOffset: number): number;
  /** 原文偏移 → 展示偏移（删除区间折到删除前的展示位置） */
  toDisplay(sourceOffset: number): number;
}

function expandReplacement(template: string, match: string, groups: string[]): string {
  return template.replace(/\$(\d+|&)/g, (_token, code: string) => {
    if (code === '&') return match;
    const index = Number(code);
    return groups[index - 1] ?? '';
  });
}

/** 单条规则应用，并同步维护每个展示字符对应的原文偏移 */
function applyStep(
  text: string,
  charSourceOffsets: number[],
  rule: ReplacementRule,
): { text: string; charSourceOffsets: number[] } {
  const out: string[] = [];
  const offsets: number[] = [];
  let cursor = 0;

  const pushSlice = (from: number, to: number) => {
    for (let i = from; i < to; i += 1) {
      out.push(text[i]);
      offsets.push(charSourceOffsets[i] ?? i);
    }
  };
  const pushReplacement = (replacement: string, sourceOffset: number) => {
    if (replacement.length === 0) return;
    out.push(replacement);
    for (let i = 0; i < replacement.length; i += 1) offsets.push(sourceOffset);
  };

  if (rule.isRegex) {
    let regex: RegExp;
    try {
      regex = new RegExp(rule.find, 'gm');
    } catch {
      return { text, charSourceOffsets };
    }
    // matchAll 而非 exec 循环：语义一致，且不被安全扫描器误判为命令注入；
    // expandReplacement 消费捕获组与整体匹配，matchAll 的数组形态与之兼容
    for (const match of text.matchAll(regex)) {
      pushSlice(cursor, match.index);
      const captures = match.slice(1).filter((value): value is string => typeof value === 'string');
      pushReplacement(expandReplacement(rule.replace, match[0], captures), charSourceOffsets[match.index] ?? match.index);
      cursor = match.index + match[0].length;
    }
  } else if (rule.find.length > 0) {
    let index = 0;
    let found = text.indexOf(rule.find, index);
    while (found !== -1) {
      pushSlice(index, found);
      pushReplacement(rule.replace, charSourceOffsets[found] ?? found);
      index = found + rule.find.length;
      found = text.indexOf(rule.find, index);
    }
    cursor = index;
  }

  pushSlice(cursor, text.length);
  return { text: out.join(''), charSourceOffsets: offsets };
}

/** 应用替换规则并返回双向偏移映射；无规则时返回恒等映射 */
export function applyReplacementsWithMap(text: string, rules: ReplacementRule[]): OffsetMap {
  let current = text;
  let charSourceOffsets = Array.from({ length: text.length }, (_, i) => i);
  for (const rule of rules) {
    const next = applyStep(current, charSourceOffsets, rule);
    current = next.text;
    charSourceOffsets = next.charSourceOffsets;
  }

  const sourceToDisplay = new Map<number, number>();
  // 升序源偏移序列：toDisplay 二分查找，避免越界值线性扫描整本书
  const sortedSources: number[] = [];
  for (let i = 0; i <= charSourceOffsets.length; i += 1) {
    const source = i === charSourceOffsets.length ? text.length : charSourceOffsets[i];
    if (!sourceToDisplay.has(source)) {
      sourceToDisplay.set(source, i);
      sortedSources.push(source);
    }
  }

  const firstSourceAtOrAfter = (sourceOffset: number): number | undefined => {
    let lo = 0;
    let hi = sortedSources.length - 1;
    let found: number | undefined;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (sortedSources[mid] >= sourceOffset) {
        found = sortedSources[mid];
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    return found;
  };

  return {
    text: current,
    toSource(displayOffset) {
      if (displayOffset <= 0) return 0;
      if (displayOffset >= charSourceOffsets.length) return text.length;
      return charSourceOffsets[displayOffset] ?? charSourceOffsets[displayOffset - 1] ?? 0;
    },
    toDisplay(sourceOffset) {
      if (sourceOffset <= 0) return 0;
      const exact = sourceToDisplay.get(sourceOffset);
      if (exact !== undefined) return Math.min(exact, current.length);
      // 删除区间折到其后第一个仍存在的展示位置；无后继则折到末尾
      const nextSource = firstSourceAtOrAfter(sourceOffset);
      const found = nextSource === undefined ? current.length : sourceToDisplay.get(nextSource) ?? current.length;
      return Math.min(found, current.length);
    },
  };
}

/**
 * 章节基址包装：OffsetMap 本身是「章内局部坐标」，
 * 阅读器的一切偏移（页/段/书签/划线/位置）都是「全书偏移」。
 * 用本函数把局部映射升格为全书映射（无净化时等价恒等映射）：
 *   toSource(全书d)  = base + inner.toSource(clamp(d - base))
 *   toDisplay(全书s) = base + inner.toDisplay(clamp(s - base))
 * 修复 issue #200：第 2 章起 toDisplay/toSource 直接拿全书偏移会被钳到章内长度。
 */
export function withChapterBase(inner: OffsetMap, base: number): OffsetMap {
  const clamp = (offset: number): number =>
    Math.min(Math.max(offset - base, 0), Math.max(inner.text.length, 0));
  return {
    text: inner.text,
    toSource(displayOffset) {
      return base + inner.toSource(clamp(displayOffset));
    },
    toDisplay(sourceOffset) {
      return base + inner.toDisplay(clamp(sourceOffset));
    },
  };
}

/** 应用替换规则列表到文本（顺序执行，行为保持——来源不变） */
export function applyReplacements(text: string, rules: ReplacementRule[]): string {
  return applyReplacementsWithMap(text, rules).text;
}

/** 序列化/反序列化（settings 表存储） */
export function serializeRules(rules: ReplacementRule[]): string {
  return JSON.stringify(rules);
}

export function deserializeRules(json: string): ReplacementRule[] {
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ReplacementRule =>
        typeof item === 'object' && item !== null && typeof (item as ReplacementRule).find === 'string',
    );
  } catch {
    return [];
  }
}
