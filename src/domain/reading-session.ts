/**
 * 阅读会话字数累加器（issue #244）：按「章内前进」累计字数，切章不串全书偏移。
 *
 * `#32/#48` 之前直接用 `lastKnownOffsetRef - session.startOffset` 算本次会话字数：
 * 阅读器内切章（上一章/下一章/拖动条/目录/书签/翻页尾续章）都不重开会话，
 * 结算时就成了「最后一章起点 − 第一章起点」的全书偏移差，字数系统性虚高。
 * 改成每章单独结算净前进量并累加，离开阅读器时一次取走。
 */

export interface ReadingSessionTracker {
  /** 进入阅读器：重置累计，基点 = 当前展示偏移 */
  start(offset: number): void;
  /** 同章阅读位置更新 */
  update(offset: number): void;
  /** 切章：把本章净前进量结算进累计，基点移到新章起点；未开始则不做事 */
  switchChapter(offset: number): void;
  /** 离开阅读器：结算本章并返回累计字数；未开始返回 0 */
  finish(): number;
}

export function createReadingSessionTracker(): ReadingSessionTracker {
  let active = false;
  let accumulated = 0;
  let baseOffset = 0;
  let currentOffset = 0;

  const settleCurrentChapter = (): void => {
    if (currentOffset > baseOffset) accumulated += currentOffset - baseOffset;
  };

  return {
    start(offset: number) {
      active = true;
      accumulated = 0;
      baseOffset = offset;
      currentOffset = offset;
    },
    update(offset: number) {
      if (!active) return;
      currentOffset = offset;
    },
    switchChapter(offset: number) {
      if (!active) return;
      settleCurrentChapter();
      baseOffset = offset;
      currentOffset = offset;
    },
    finish() {
      if (!active) return 0;
      settleCurrentChapter();
      const result = accumulated;
      active = false;
      accumulated = 0;
      baseOffset = 0;
      currentOffset = 0;
      return result;
    },
  };
}
