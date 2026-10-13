import { describe, expect, it } from "vitest";
import { clampIndex, keepFromExcluded, rangeSelect, stepIndex, toggleSelection, totalDurationMs, visibleFrameRange, thumbnailObjectUrl, groupTrimFrames, groupForFrame, selectFrameRange } from "./trim";

describe("范围全选和反选", () => {
  it("全选跳过已删除帧", () => {
    expect([...selectFrameRange(new Set([1]), new Set([1, 3]), 0, 5, false)]).toEqual([0, 2, 4]);
  });
  it("组内反选保留组外选择，反选两次恢复", () => {
    const selected = new Set([0, 2, 5]);
    const excluded = new Set([3]);
    const inverted = selectFrameRange(selected, excluded, 2, 5, true);
    expect([...inverted].sort()).toEqual([0, 4, 5]);
    expect([...selectFrameRange(inverted, excluded, 2, 5, true)].sort()).toEqual([0, 2, 5]);
    expect([...selected]).toEqual([0, 2, 5]);
  });
  it("尾组全选不改变组外选择", () => {
    expect([...selectFrameRange(new Set([0]), new Set([4]), 4, 6, false)]).toEqual([0, 5]);
    expect([...selectFrameRange(new Set([0]), new Set([4, 5]), 4, 6, true)]).toEqual([0]);
  });
});

describe("半秒分组", () => {
  it("按播放时间处理边界和尾组", () => {
    const frames = [0, 100, 490, 500, 700, 1000].map((timeMs, index) => ({ index, timeMs, delayCs: 10 }));
    const groups = groupTrimFrames(frames);
    expect(groups.map(({ start, end }) => [start, end])).toEqual([[0, 3], [3, 5], [5, 6]]);
    expect(groupForFrame(groups, 2)).toBe(0);
    expect(groupForFrame(groups, 3)).toBe(1);
    expect(groupForFrame(groups, 5)).toBe(2);
    expect(groups[2]!.endMs).toBe(1100);
    expect(rangeSelect(groups[0]!.start, groups[2]!.start)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("长停留帧不重复分组，零延迟按播放规则处理", () => {
    expect(groupTrimFrames([])).toEqual([]);
    expect(groupTrimFrames([{ index: 0, timeMs: 0, delayCs: 100 }, { index: 1, timeMs: 1000, delayCs: 0 }]))
      .toEqual([{ start: 0, end: 1, startMs: 0, endMs: 1000 }, { start: 1, end: 2, startMs: 1000, endMs: 1100 }]);
  });
});

describe("渐进时间轴", () => {
  it("长时间轴只挂载可见帧及邻近帧", () => {
    expect(visibleFrameRange(1777, 72, 0, 1280)).toEqual({ start: 0, end: 22 });
    expect(visibleFrameRange(1777, 72, 8000, 1280)).toEqual({ start: 94, end: 122 });
    expect(visibleFrameRange(1777, 72, 1776 * 80 - 1200, 1280).end).toBe(1777);
    expect(visibleFrameRange(3, 72, 0, 1280)).toEqual({ start: 0, end: 3 });
    expect(visibleFrameRange(0, 72, 0, 1280)).toEqual({ start: 0, end: 0 });
  });

  it("短地址保存胶片原始数据", async () => {
    const url = thumbnailObjectUrl("data:image/png;base64,AQIDBA==");
    try {
      expect(url.startsWith("blob:")).toBe(true);
      expect(url.length).toBeLessThan(100);
      const response = await fetch(url);
      expect(response.headers.get("content-type")).toBe("image/png");
      expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([1, 2, 3, 4]);
    } finally { URL.revokeObjectURL(url); }
  });
});

describe("keepFromExcluded", () => {
  it("排除中间帧后返回升序保留帧", () => {
    expect(keepFromExcluded(5, new Set([1, 3]))).toEqual([0, 2, 4]);
  });
  it("无排除时返回全部帧", () => {
    expect(keepFromExcluded(3, new Set())).toEqual([0, 1, 2]);
  });
  it("全部排除时返回空", () => {
    expect(keepFromExcluded(2, new Set([0, 1]))).toEqual([]);
  });
});

describe("rangeSelect", () => {
  it("双向区间都按升序返回", () => {
    expect(rangeSelect(1, 4)).toEqual([1, 2, 3, 4]);
    expect(rangeSelect(4, 1)).toEqual([1, 2, 3, 4]);
    expect(rangeSelect(2, 2)).toEqual([2]);
  });
});

describe("clampIndex / stepIndex", () => {
  it("钳制到 [0, frameCount-1]", () => {
    expect(clampIndex(-3, 5)).toBe(0);
    expect(clampIndex(9, 5)).toBe(4);
    expect(clampIndex(2, 5)).toBe(2);
  });
  it("步进不越界", () => {
    expect(stepIndex(4, 1, 5)).toBe(4);
    expect(stepIndex(0, -1, 5)).toBe(0);
    expect(stepIndex(1, 10, 5)).toBe(4);
  });
});

describe("totalDurationMs", () => {
  it("累加保留帧的 delayCs（0 视为 100ms）", () => {
    const frames = [
      { index: 0, delayCs: 10, timeMs: 0 },
      { index: 1, delayCs: 0, timeMs: 100 },
      { index: 2, delayCs: 5, timeMs: 200 },
    ];
    expect(totalDurationMs(frames, [0, 2])).toBe(150);
    expect(totalDurationMs(frames, [1])).toBe(100);
  });
  it("delayCs 为 1 也按 100ms 计（浏览器钳制）", () => {
    const frames = [
      { index: 0, delayCs: 1, timeMs: 0 },
      { index: 1, delayCs: 2, timeMs: 100 },
    ];
    expect(totalDurationMs(frames, [0, 1])).toBe(120);
  });
});

describe("toggleSelection", () => {
  it("不存在则加入、存在则移除，且返回新集合", () => {
    const base = new Set([1]);
    const added = toggleSelection(base, 3);
    expect([...added].sort()).toEqual([1, 3]);
    expect(base.has(3)).toBe(false);
    const removed = toggleSelection(added, 1);
    expect([...removed]).toEqual([3]);
  });
});
