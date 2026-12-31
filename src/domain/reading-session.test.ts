import { describe, expect, it } from 'vitest';

import { createReadingSessionTracker } from '@/domain/reading-session';

describe('createReadingSessionTracker（issue #244）', () => {
  it('同章前进：按净前进量结算', () => {
    const tracker = createReadingSessionTracker();
    tracker.start(100);
    tracker.update(250);
    expect(tracker.finish()).toBe(150);
  });

  it('同章往回读不产生负数，也不抵消已读', () => {
    const tracker = createReadingSessionTracker();
    tracker.start(100);
    tracker.update(300); // +200
    tracker.update(120); // 回读
    expect(tracker.finish()).toBe(20);
  });

  it('跨章累计：切章不再出现全书偏移差（#32 症状）', () => {
    const tracker = createReadingSessionTracker();
    tracker.start(0); // 第 1 章起点
    tracker.update(800); // 第 1 章读 800 字
    tracker.switchChapter(10_000); // 切到第 2 章（全书偏移 10000）
    tracker.update(10_600); // 第 2 章读 600 字
    tracker.switchChapter(61_000); // 切到第 10 章
    tracker.update(61_300); // 第 10 章读 300 字
    // 旧算法：61400 - 0 = 61400；正确值：800 + 600 + 300
    expect(tracker.finish()).toBe(1700);
  });

  it('未开始 = 不计字；finish 后再次 start 重新计数', () => {
    const tracker = createReadingSessionTracker();
    tracker.update(500);
    tracker.switchChapter(900);
    expect(tracker.finish()).toBe(0);

    tracker.start(1000);
    tracker.update(1100);
    expect(tracker.finish()).toBe(100);

    tracker.start(2000);
    tracker.update(2050);
    expect(tracker.finish()).toBe(50);
  });

  it('切章时把待结算的本章进度带走（不丢）', () => {
    const tracker = createReadingSessionTracker();
    tracker.start(0);
    tracker.update(400);
    tracker.switchChapter(5000);
    tracker.update(5100);
    expect(tracker.finish()).toBe(500);
  });
});
