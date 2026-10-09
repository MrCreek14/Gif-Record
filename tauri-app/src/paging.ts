/**
 * 最近录制分页
 */
export const PAGE_SIZE = 12;

export function pageSlice<T>(
  items: readonly T[],
  visible: number,
): { items: T[]; hasMore: boolean; remaining: number } {
  const count = Math.min(Math.max(visible, 0), items.length);
  return {
    items: items.slice(0, count),
    hasMore: count < items.length,
    remaining: items.length - count,
  };
}
