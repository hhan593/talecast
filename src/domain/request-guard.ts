/**
 * 异步请求序号守卫（issue #240）：给每个发起的请求发一个递增序号，
 * 响应回来时序号已不是最新（被更新的请求或 clear 作废）则丢弃结果。
 * 纯逻辑，便于在 node 环境下单测。
 */
export interface RequestGuard {
  /** 发起新请求，返回本次请求的序号（同时作废此前所有在途请求） */
  next(): number;
  /** 作废全部在途请求（清空结果时用），返回新序号 */
  invalidate(): number;
  /** 该序号是否仍是最新一次请求 */
  isCurrent(token: number): boolean;
}

export function createRequestGuard(): RequestGuard {
  let latest = 0;
  return {
    next() {
      latest += 1;
      return latest;
    },
    invalidate() {
      latest += 1;
      return latest;
    },
    isCurrent(token: number) {
      return token !== 0 && token === latest;
    },
  };
}
