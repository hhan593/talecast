import { describe, expect, it } from 'vitest';

import { createRequestGuard } from '@/domain/request-guard';

describe('createRequestGuard（issue #240）', () => {
  it('只有最新一次请求的序号被视为当前', () => {
    const guard = createRequestGuard();
    const first = guard.next();
    expect(guard.isCurrent(first)).toBe(true);
    const second = guard.next();
    expect(guard.isCurrent(first)).toBe(false);
    expect(guard.isCurrent(second)).toBe(true);
  });

  it('invalidate 作废所有在途请求', () => {
    const guard = createRequestGuard();
    const token = guard.next();
    guard.invalidate();
    expect(guard.isCurrent(token)).toBe(false);
  });

  it('invalidate 之后发起的新请求仍是当前', () => {
    const guard = createRequestGuard();
    guard.invalidate();
    const token = guard.next();
    expect(guard.isCurrent(token)).toBe(true);
  });

  it('未发起过请求时任何序号都不是当前', () => {
    const guard = createRequestGuard();
    expect(guard.isCurrent(0)).toBe(false);
    expect(guard.isCurrent(1)).toBe(false);
  });
});
