import { describe, expect, it } from "vitest";
import { PAGE_SIZE, pageSlice } from "./paging";

const items = Array.from({ length: 30 }, (_, index) => index);

describe("pageSlice", () => {
  it("首页只暴露一页数据", () => {
    const page = pageSlice(items, PAGE_SIZE);
    expect(page.items).toHaveLength(PAGE_SIZE);
    expect(page.items[0]).toBe(0);
    expect(page.hasMore).toBe(true);
    expect(page.remaining).toBe(items.length - PAGE_SIZE);
  });

  it("加载更多后追加下一页", () => {
    const page = pageSlice(items, PAGE_SIZE * 2);
    expect(page.items).toHaveLength(PAGE_SIZE * 2);
    expect(page.items.at(-1)).toBe(PAGE_SIZE * 2 - 1);
    expect(page.remaining).toBe(items.length - PAGE_SIZE * 2);
  });

  it("全部加载后没有更多", () => {
    const page = pageSlice(items, PAGE_SIZE * 3);
    expect(page.items).toHaveLength(items.length);
    expect(page.hasMore).toBe(false);
    expect(page.remaining).toBe(0);
  });

  it("数量不足一页或收缩时不越界", () => {
    const page = pageSlice([1, 2, 3], PAGE_SIZE);
    expect(page.items).toEqual([1, 2, 3]);
    expect(page.hasMore).toBe(false);
    expect(page.remaining).toBe(0);
  });
});
