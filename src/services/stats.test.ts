import { describe, expect, it } from 'vitest';

import { createStatsService, localDateKey } from './stats';
import { FakeSettingsRepository } from './fakes';

describe('stats service', () => {
  it('默认值为零', async () => {
    const service = createStatsService({ settingsRepository: new FakeSettingsRepository() });
    const stats = await service.getStats();
    expect(stats.todayMs).toBe(0);
    expect(stats.todayChars).toBe(0);
  });

  it('recordSession 累计时长与字数', async () => {
    const service = createStatsService({ settingsRepository: new FakeSettingsRepository() });
    await service.recordSession(60_000, 500);
    const stats = await service.getStats();
    expect(stats.todayMs).toBe(60_000);
    expect(stats.todayChars).toBe(500);
  });

  it('日期键按设备本地时区切日，而不是 UTC（B4）', () => {
    // 本地构造的 00:30 在任何时区都应记到当天；UTC 写法在东八区会落到前一天
    expect(localDateKey(new Date(2026, 11, 15, 0, 30))).toBe('2026-12-15');
    expect(localDateKey(new Date(2026, 11, 15, 23, 59))).toBe('2026-12-15');
    expect(localDateKey(new Date(2026, 0, 1, 0, 0))).toBe('2026-01-01');
  });

  it('跨天会话把时长记到本地当天，累计不清零', async () => {
    const settings = new FakeSettingsRepository();
    const beforeMidnight = new Date(2026, 11, 15, 23, 59);
    const service = createStatsService({ settingsRepository: settings, now: () => beforeMidnight });
    await service.recordSession(60_000, 500);

    const afterMidnight = new Date(2026, 11, 16, 0, 1);
    const nextDay = createStatsService({ settingsRepository: settings, now: () => afterMidnight });
    const stats = await nextDay.getStats();
    expect(stats.date).toBe('2026-12-16');
    expect(stats.todayMs).toBe(0);
    expect(stats.totalMs).toBe(60_000);

    await nextDay.recordSession(120_000, 1_000);
    const after = await nextDay.getStats();
    expect(after.todayMs).toBe(120_000);
    expect(after.todayChars).toBe(1_000);
    expect(after.totalMs).toBe(180_000);
  });
});
