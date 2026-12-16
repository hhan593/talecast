/**
 * 收听进度映射（A11/A12）：段队列偏移 ↔ 章内进度比例 ↔ 目标段下标。
 *
 * 背景：段是合成与缓存单元，但用户直觉里的进度条是「本章播了多少」。
 * 段时长要等音频加载后才可知（AudioPlayer.getDuration），因此段内位置
 * 统一用「段内毫秒比例 × 段文本长度」估算成字符位移——进度条单调、
 * 拖动可定位，纯函数便于测试（不依赖播放器实现）。
 */

/** 比例归一化：非有限值（NaN/Infinity）与越界都收敛到 [0,1] */
export function clampRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0;
  return Math.min(Math.max(ratio, 0), 1);
}

/** 章内进度比例：offset 落在 [chapterStart, chapterEnd)；空章（跨度 <= 0）返回 0 */
export function chapterProgressRatio(
  chapterStart: number,
  chapterEnd: number,
  offset: number,
): number {
  const span = chapterEnd - chapterStart;
  if (span <= 0) return 0;
  return clampRatio((offset - chapterStart) / span);
}

/** 比例 → 章内字符偏移（取整，落在 [chapterStart, chapterEnd]） */
export function offsetAtRatio(chapterStart: number, chapterEnd: number, ratio: number): number {
  const span = Math.max(chapterEnd - chapterStart, 0);
  return chapterStart + Math.round(clampRatio(ratio) * span);
}

/**
 * 段内估算字符数。时长未知（null/<=0）按 0 计——宁可进度停在段首，
 * 也不要用「时长 0」除出 Infinity 把进度条顶到章末。
 */
export function intraSegmentChars(
  positionMs: number,
  durationMs: number | null,
  segmentLength: number,
): number {
  if (durationMs === null || durationMs <= 0 || segmentLength <= 0) return 0;
  if (!Number.isFinite(positionMs)) return 0;
  return Math.round(clampRatio(positionMs / durationMs) * segmentLength);
}

/** 目标段下标：offsets 为各段起始偏移（严格递增），返回包含该偏移的段；空数组返回 0 */
export function segmentIndexAtOffset(offsets: number[], offset: number): number {
  if (offsets.length === 0) return 0;
  let low = 0;
  let high = offsets.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (offsets[mid] <= offset) low = mid;
    else high = mid - 1;
  }
  return low;
}

/** 毫秒 → m:ss（段内进度提示用；负数与非有限值按 0） */
export function formatClock(ms: number): string {
  const safe = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalSeconds = Math.floor(safe / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}
