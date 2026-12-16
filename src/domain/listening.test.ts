import { describe, expect, it } from 'vitest';

import {
  chapterProgressRatio,
  clampRatio,
  formatClock,
  intraSegmentChars,
  offsetAtRatio,
  segmentIndexAtOffset,
} from './listening';

describe('clampRatio', () => {
  it('区间内的有限值保持原样', () => {
    expect(clampRatio(0)).toBe(0);
    expect(clampRatio(0.25)).toBe(0.25);
    expect(clampRatio(1)).toBe(1);
  });

  it('越界比例收敛到 [0,1] 边界', () => {
    expect(clampRatio(1.5)).toBe(1);
    expect(clampRatio(-0.3)).toBe(0);
  });

  it('非有限值收敛为 0', () => {
    expect(clampRatio(NaN)).toBe(0);
    expect(clampRatio(Infinity)).toBe(0);
    expect(clampRatio(-Infinity)).toBe(0);
  });
});

describe('chapterProgressRatio', () => {
  it('按章跨度线性映射偏移', () => {
    expect(chapterProgressRatio(0, 1000, 250)).toBe(0.25);
    expect(chapterProgressRatio(100, 300, 150)).toBe(0.25);
  });

  it('负数与越界偏移收敛到 [0,1]', () => {
    expect(chapterProgressRatio(0, 1000, -100)).toBe(0);
    expect(chapterProgressRatio(0, 1000, 5000)).toBe(1);
  });

  it('空章（跨度 <= 0）返回 0', () => {
    expect(chapterProgressRatio(100, 100, 90)).toBe(0);
    expect(chapterProgressRatio(100, 50, 80)).toBe(0);
  });

  it('非有限偏移收敛为 0', () => {
    expect(chapterProgressRatio(0, 1000, NaN)).toBe(0);
    expect(chapterProgressRatio(0, 1000, Infinity)).toBe(0);
    expect(chapterProgressRatio(0, 1000, -Infinity)).toBe(0);
  });
});

describe('offsetAtRatio', () => {
  it('按比例映射并取整', () => {
    expect(offsetAtRatio(0, 1000, 0.25)).toBe(250);
    expect(offsetAtRatio(100, 500, 0.5)).toBe(300);
    expect(offsetAtRatio(0, 1000, 0.555)).toBe(555);
  });

  it('比例越界收敛为章首与章末', () => {
    expect(offsetAtRatio(100, 1000, -0.5)).toBe(100);
    expect(offsetAtRatio(100, 1000, 1.5)).toBe(1000);
  });

  it('空章总是返回章首', () => {
    expect(offsetAtRatio(300, 300, 0.7)).toBe(300);
    expect(offsetAtRatio(300, 100, 0.7)).toBe(300);
  });

  it('非有限比例收敛为 0，回到章首', () => {
    expect(offsetAtRatio(100, 1000, NaN)).toBe(100);
    expect(offsetAtRatio(100, 1000, Infinity)).toBe(100);
    expect(offsetAtRatio(100, 1000, -Infinity)).toBe(100);
  });
});

describe('intraSegmentChars', () => {
  it('段内字符数与位置比例成正比', () => {
    expect(intraSegmentChars(500, 1000, 120)).toBe(60);
    expect(intraSegmentChars(0, 1000, 120)).toBe(0);
    expect(intraSegmentChars(1000, 1000, 120)).toBe(120);
  });

  it('越界位置收敛到 0 或段长', () => {
    expect(intraSegmentChars(-50, 1000, 120)).toBe(0);
    expect(intraSegmentChars(2000, 1000, 120)).toBe(120);
  });

  it('durationMs 为 null 时返回 0', () => {
    expect(intraSegmentChars(500, null, 120)).toBe(0);
  });

  it('durationMs 为 0 或负数时返回 0', () => {
    expect(intraSegmentChars(500, 0, 120)).toBe(0);
    expect(intraSegmentChars(500, -10, 120)).toBe(0);
  });

  it('segmentLength <= 0 时返回 0', () => {
    expect(intraSegmentChars(500, 1000, 0)).toBe(0);
    expect(intraSegmentChars(500, 1000, -5)).toBe(0);
  });

  it('非有限位置返回 0', () => {
    expect(intraSegmentChars(NaN, 1000, 120)).toBe(0);
    expect(intraSegmentChars(Infinity, 1000, 120)).toBe(0);
    expect(intraSegmentChars(-Infinity, 1000, 120)).toBe(0);
  });
});

describe('segmentIndexAtOffset', () => {
  const offsets = [0, 100, 250, 400];

  it('空数组返回 0', () => {
    expect(segmentIndexAtOffset([], 500)).toBe(0);
  });

  it('offset 小于首段偏移返回 0', () => {
    expect(segmentIndexAtOffset(offsets, -10)).toBe(0);
    expect(segmentIndexAtOffset([100, 250], 50)).toBe(0);
  });

  it('offset 恰好等于某段起点返回该段下标', () => {
    expect(segmentIndexAtOffset(offsets, 0)).toBe(0);
    expect(segmentIndexAtOffset(offsets, 100)).toBe(1);
    expect(segmentIndexAtOffset(offsets, 250)).toBe(2);
    expect(segmentIndexAtOffset(offsets, 400)).toBe(3);
  });

  it('offset 落在段中间返回所属段下标', () => {
    expect(segmentIndexAtOffset(offsets, 120)).toBe(1);
    expect(segmentIndexAtOffset(offsets, 300)).toBe(2);
  });

  it('offset 落在最后一段之后返回最后一段下标', () => {
    expect(segmentIndexAtOffset(offsets, 999)).toBe(3);
    expect(segmentIndexAtOffset([0], 999)).toBe(0);
  });
});

describe('formatClock', () => {
  it('零、负数与不足一秒向下取整', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(-1000)).toBe('0:00');
    expect(formatClock(999)).toBe('0:00');
    expect(formatClock(1500)).toBe('0:01');
  });

  it('非有限值按 0', () => {
    expect(formatClock(NaN)).toBe('0:00');
    expect(formatClock(Infinity)).toBe('0:00');
    expect(formatClock(-Infinity)).toBe('0:00');
  });

  it('跨分钟与秒补零', () => {
    expect(formatClock(61_000)).toBe('1:01');
    expect(formatClock(3_599_000)).toBe('59:59');
  });

  it('超过一小时仍按分钟累计', () => {
    expect(formatClock(3_661_000)).toBe('61:01');
  });
});
