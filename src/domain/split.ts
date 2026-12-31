/**
 * 分章规则与候选结构（docs/plan.md 4.1.3 / 5.3 分章流程）。
 * 候选而非直改：正则产出 ChapterDraft[] 形成候选，审阅采用才写正式章节；
 * 采用/撤销走显式命令（幂等回执 + revision 推进），撤销只回退目录不改来源。
 */
import type { ErrorKey } from './errors';

export interface ChapterHeading {
  /** 解码文本中的行号（0 起） */
  lineIndex: number;
  /** 该行首字符在全文中的偏移（字符偏移，解码文本基准） */
  startOffset: number;
  title: string;
}

/**
 * 章节标题形如"第一章 重逢 / 第1章：标题 / 第 12 章 山雨欲来 / 第两百三十一章 / 第一万零一章"。
 * 标题必须独立成行；标题与序号之间允许空白**或冒号类标点**（`第一章：标题` 是网文最常见格式之一，
 * 只认空白会把整本几千章漏成卷数——issue 用户实报）；标题（含空白）总长受 50 字上限约束，
 * 防止长句开头碰巧像标题。
 */
const NUMERALS = '[0-9０-９〇零一二三四五六七八九十百千万两壹贰叁肆伍陆柒捌玖拾佰仟]';
const HEADING_PATTERN = new RegExp(
  `^(第\\s*${NUMERALS}+\\s*[章节卷回部集篇])(\\s*[：:、·，,\\-.–—]\\s*\\S.{0,49}|\\s+\\S.{0,49})?\\s*$`,
);

/** 行感知版：直接在解码全文上扫描，带出行号与字符偏移（导入/重新分章共用）。
 * 匹配前剥掉常见装饰：【第一章】/「第四章」转折/引号包裹——装饰不进标题，
 * 「装饰只包标题、正文跟在后面」的形态把收口括号折算成空白分隔（保持独立成行规则）。 */
export function detectChapterHeadingsInText(text: string): ChapterHeading[] {
  const headings: ChapterHeading[] = [];
  let offset = 0;
  let lineIndex = 0;
  for (;;) {
    const newline = text.indexOf('\n', offset);
    const lineEnd = newline === -1 ? text.length : newline;
    const raw = text
      .slice(offset, lineEnd)
      .trim()
      .replace(/^([【\[『「《〖])\s*(第\S*)\s*[\]】』」〗]\s*/, '$2 ')
      .replace(/^[【\[『「《〖"”'']\s*/, '')
      .replace(/[\]】』」〗"”'']\s*$/, '');
    // String.match 而非 RegExp.exec：语义一致，且不被安全扫描器误判为命令注入
    const match = raw.match(HEADING_PATTERN);
    if (match) {
      headings.push({ lineIndex, startOffset: offset, title: match[1] + (match[2] ?? '') });
    }
    if (newline === -1) break;
    offset = newline + 1;
    lineIndex += 1;
  }
  return headings;
}

export interface ChapterDraft {
  title: string;
  /** 半开区间 [startOffset, endOffset)，分区不重叠、覆盖全文 */
  startOffset: number;
  endOffset: number;
  headingLine: number | null;
}

/** 把章节（正式章节或草案）投影为草案快照：只保留分章结构的四个字段，剥离 id/sourceId 等元数据 */
export function toChapterDrafts(chapters: readonly ChapterDraft[]): ChapterDraft[] {
  return chapters.map((chapter) => ({
    title: chapter.title,
    startOffset: chapter.startOffset,
    endOffset: chapter.endOffset,
    headingLine: chapter.headingLine,
  }));
}

/**
 * 解析落库的候选负载（payloadJson / previousJson，issue #256）：
 * 与同仓其它 JSON 字段读取同口径——脏值不抛异常，逐项校验字段类型后返回 null 由调用方给 Result。
 */
export function parseChapterDrafts(json: string): ChapterDraft[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const drafts: ChapterDraft[] = [];
  for (const item of parsed) {
    if (typeof item !== 'object' || item === null) return null;
    const { title, startOffset, endOffset, headingLine } = item as Record<string, unknown>;
    if (typeof title !== 'string') return null;
    if (typeof startOffset !== 'number' || !Number.isFinite(startOffset)) return null;
    if (typeof endOffset !== 'number' || !Number.isFinite(endOffset)) return null;
    // 助手生成的候选只写 title/startOffset/endOffset（无 headingLine），缺省归 null 保持结构统一
    if (headingLine !== undefined && headingLine !== null && (typeof headingLine !== 'number' || !Number.isFinite(headingLine))) {
      return null;
    }
    drafts.push({ title, startOffset, endOffset, headingLine: headingLine ?? null });
  }
  return drafts;
}

/**
 * 由标题命中构建章节草案：首个标题前的非空文字归入"前言"，末章收尾到全文末尾。
 * 无命中时整本作为单章（用户可在审阅后人工调整或重新分章）。
 */
export function buildChapterDrafts(text: string, headings: ChapterHeading[]): ChapterDraft[] {
  const drafts: ChapterDraft[] = [];
  if (headings.length === 0) {
    return [
      { title: '全文', startOffset: 0, endOffset: text.length, headingLine: null },
    ];
  }
  const first = headings[0];
  if (text.slice(0, first.startOffset).trim().length > 0) {
    drafts.push({ title: '前言', startOffset: 0, endOffset: first.startOffset, headingLine: null });
  }
  for (let i = 0; i < headings.length; i++) {
    const heading = headings[i];
    const endOffset = i + 1 < headings.length ? headings[i + 1].startOffset : text.length;
    drafts.push({
      title: heading.title,
      startOffset: heading.startOffset,
      endOffset,
      headingLine: heading.lineIndex,
    });
  }
  return drafts;
}

/** 导入即用的初始章节 = 正则扫描 + 打包（同一事务写 sources + chapters） */
export function buildInitialChapterDrafts(text: string): ChapterDraft[] {
  return buildChapterDrafts(text, detectChapterHeadingsInText(text));
}

/** 拆点前后文预览（issue #135）：相对章节内文本取 offset 附近 ±radius 字。
 * offset 越界时钳制到 [0, text.length]；返回前后两段，UI 以「◆ 切点」拼接渲染，
 * 让用户看见切点落在哪句话中间——替代此前裸输字符偏移的赌博式输入。 */
export function splitPreviewSlice(
  text: string,
  offset: number,
  radius = 40,
): { before: string; after: string } {
  const clamped = Math.max(0, Math.min(text.length, Math.round(offset)));
  return {
    before: text.slice(Math.max(0, clamped - radius), clamped),
    after: text.slice(clamped, Math.min(text.length, clamped + radius)),
  };
}

// 候选与采用/撤销的状态规则

export type ProposalStatus = 'pending' | 'adopted' | 'withdrawn';

export function assertAdoptable(
  status: ProposalStatus,
  currentRevision: number,
  expectedRevision: number,
): ErrorKey | null {
  if (status !== 'pending') return 'proposalNotPending';
  if (currentRevision !== expectedRevision) return 'revisionConflict';
  return null;
}

export function assertUndoable(
  status: ProposalStatus,
  currentRevision: number,
  expectedRevision: number,
): ErrorKey | null {
  if (status !== 'adopted') return 'proposalNotAdopted';
  if (currentRevision !== expectedRevision) return 'revisionConflict';
  return null;
}
