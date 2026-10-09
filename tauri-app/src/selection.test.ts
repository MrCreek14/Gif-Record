import { describe, expect, it } from "vitest";
import { resumeSelectionDrag } from "./selection";
it("Space 移动后恢复拖选原点", () => {
  expect(resumeSelectionDrag({ kind: "new", anchor: { x: 20, y: 30 } }, { x: 10, y: -5 })).toEqual({ kind: "new", anchor: { x: 30, y: 25 } });
  expect(resumeSelectionDrag({ kind: "resize", handle: "se", start: { x: 80, y: 60 }, origin: { x: 20, y: 30, width: 60, height: 30 } }, { x: 10, y: -5 })).toEqual({ kind: "resize", handle: "se", start: { x: 90, y: 55 }, origin: { x: 30, y: 25, width: 60, height: 30 } });
});
import {
  MIN_SIZE,
  clampRegion,
  cssToPhysicalPoint,
  cssToPhysicalRegion,
  dragIntent,
  hintCorner,
  monitorAt,
  moveRegion,
  normalizeRegion,
  physicalToCssRegion,
  placeActionBar,
  regionFromPoints,
  resizeRegion,
} from "./selection";
import type { Region } from "./types";

const screen: Region = { x: -1920, y: -120, width: 3840, height: 1200 };

describe("normalizeRegion / regionFromPoints", () => {
  it("翻转负宽高并保持左上角语义", () => {
    expect(normalizeRegion({ x: 100, y: 80, width: -40, height: -30 })).toEqual({
      x: 60,
      y: 50,
      width: 40,
      height: 30,
    });
  });

  it("支持任意方向拖出", () => {
    const reverse = regionFromPoints({ x: 300, y: 200 }, { x: 100, y: 50 });
    expect(reverse).toEqual({ x: 100, y: 50, width: 200, height: 150 });
    const forward = regionFromPoints({ x: 100, y: 50 }, { x: 300, y: 200 });
    expect(forward).toEqual(reverse);
  });
});

describe("moveRegion", () => {
  it("按 delta 平移且不改变尺寸", () => {
    const region: Region = { x: 10, y: 10, width: 100, height: 50 };
    expect(moveRegion(region, 20, -5, screen)).toEqual({ x: 30, y: 5, width: 100, height: 50 });
  });

  it("在含负原点的虚拟屏上夹取到边界", () => {
    const region: Region = { x: -1700, y: -100, width: 800, height: 400 };
    const moved = moveRegion(region, 5000, 5000, screen);
    expect(moved).toEqual({ x: 1120, y: 680, width: 800, height: 400 });
    const movedNegative = moveRegion(region, -5000, -5000, screen);
    expect(movedNegative.x).toBe(-1920);
    expect(movedNegative.y).toBe(-120);
  });
});

describe("resizeRegion", () => {
  const region: Region = { x: 100, y: 100, width: 200, height: 100 };

  it("东南角增长宽高", () => {
    expect(resizeRegion(region, "se", 30, 20, screen)).toEqual({
      x: 100,
      y: 100,
      width: 230,
      height: 120,
    });
  });

  it("西北角移动原点且固定东南角", () => {
    const resized = resizeRegion(region, "nw", 40, 30, screen);
    expect(resized.x + resized.width).toBe(300);
    expect(resized.y + resized.height).toBe(200);
    expect(resized).toEqual({ x: 140, y: 130, width: 160, height: 70 });
  });

  it("东西边仅改宽度、南北边仅改高度", () => {
    expect(resizeRegion(region, "e", -50, 999, screen)).toEqual({
      x: 100,
      y: 100,
      width: 150,
      height: 100,
    });
    expect(resizeRegion(region, "n", 999, 25, screen)).toEqual({
      x: 100,
      y: 125,
      width: 200,
      height: 75,
    });
  });

  it("遵守最小边长", () => {
    const tiny = resizeRegion(region, "se", -500, -500, screen, MIN_SIZE);
    expect(tiny.width).toBe(MIN_SIZE);
    expect(tiny.height).toBe(MIN_SIZE);
    expect(tiny.x).toBe(100);
    expect(tiny.y).toBe(100);
  });

  it("不越出虚拟屏边界", () => {
    const resized = resizeRegion({ x: -1920, y: -120, width: 100, height: 100 }, "nw", -500, -500, screen);
    expect(resized.x).toBe(-1920);
    expect(resized.y).toBe(-120);
  });
});

describe("clampRegion", () => {
  it("裁掉越界部分", () => {
    const region: Region = { x: 1100, y: 680, width: 900, height: 900 };
    expect(clampRegion(region, screen)).toEqual({ x: 1100, y: 680, width: 820, height: 400 });
  });
});

describe("CSS / 物理坐标换算", () => {
  it("加回负原点换算为物理坐标", () => {
    const point = cssToPhysicalPoint(screen, 1, { x: 10, y: 20 });
    expect(point).toEqual({ x: -1910, y: -100 });
  });

  it("按缩放比换算物理矩形", () => {
    const physical = cssToPhysicalRegion(screen, 2, { x: 100, y: 50, width: 200, height: 100 });
    expect(physical).toEqual({ x: -1720, y: -20, width: 400, height: 200 });
  });

  it("物理转 CSS 为上述换算的逆运算", () => {
    const bounds: Region = { x: 0, y: 0, width: 1920, height: 1080 };
    const css: Region = { x: 12, y: 24, width: 300, height: 200 };
    const physical = cssToPhysicalRegion(bounds, 1.5, css);
    const back = physicalToCssRegion(bounds, 1.5, physical);
    expect(back.x).toBeCloseTo(css.x, 5);
    expect(back.y).toBeCloseTo(css.y, 5);
    expect(back.width).toBeCloseTo(css.width, 5);
    expect(back.height).toBeCloseTo(css.height, 5);
  });
});

const dualMonitors: Region[] = [
  { x: -1920, y: 0, width: 1920, height: 1080 },
  { x: 0, y: 0, width: 1920, height: 1080 },
];

describe("monitorAt", () => {
  it("命中左屏与右屏", () => {
    expect(monitorAt({ x: -1000, y: 500 }, dualMonitors)).toEqual(dualMonitors[0]);
    expect(monitorAt({ x: 1000, y: 500 }, dualMonitors)).toEqual(dualMonitors[1]);
  });

  it("接缝点归右侧屏幕，屏幕外返回空", () => {
    expect(monitorAt({ x: 0, y: 0 }, dualMonitors)).toEqual(dualMonitors[1]);
    expect(monitorAt({ x: 1920, y: 500 }, dualMonitors)).toBeNull();
    expect(monitorAt({ x: -2000, y: 500 }, dualMonitors)).toBeNull();
  });
});

describe("hintCorner", () => {
  it("放在光标所在屏幕左下角（左右并排）", () => {
    const bounds: Region = { x: -1920, y: 0, width: 3840, height: 1080 };
    const left = physicalToCssRegion(bounds, 1, dualMonitors[0]!);
    expect(hintCorner(left, { width: 3840, height: 1080 }, 16)).toEqual({ left: 16, bottom: 16 });
    const right = physicalToCssRegion(bounds, 1, dualMonitors[1]!);
    expect(hintCorner(right, { width: 3840, height: 1080 }, 16)).toEqual({ left: 1936, bottom: 16 });
  });

  it("上下叠放时贴各自屏幕底部", () => {
    const bounds: Region = { x: 0, y: 0, width: 1920, height: 2160 };
    const lower = physicalToCssRegion(bounds, 1, { x: 0, y: 1080, width: 1920, height: 1080 });
    expect(hintCorner(lower, { width: 1920, height: 2160 }, 16)).toEqual({ left: 16, bottom: 16 });
    const upper = physicalToCssRegion(bounds, 1, { x: 0, y: 0, width: 1920, height: 1080 });
    expect(hintCorner(upper, { width: 1920, height: 2160 }, 16)).toEqual({ left: 16, bottom: 1096 });
  });

  it("按缩放比换算后仍贴屏幕内左侧", () => {
    const bounds: Region = { x: 0, y: 0, width: 2560, height: 1440 };
    const monitor = physicalToCssRegion(bounds, 2, { x: 0, y: 0, width: 2560, height: 1440 });
    expect(hintCorner(monitor, { width: 1280, height: 720 }, 12)).toEqual({ left: 12, bottom: 12 });
  });
});

describe("placeActionBar", () => {
  const bar = { width: 360, height: 52 };

  it("默认贴选区下方居中", () => {
    const region: Region = { x: 100, y: 100, width: 400, height: 300 };
    expect(placeActionBar(region, bar, dualMonitors)).toEqual({ x: 120, y: 408 });
  });

  it("下方放不下时翻到上方", () => {
    const region: Region = { x: 100, y: 900, width: 400, height: 150 };
    expect(placeActionBar(region, bar, dualMonitors)).toEqual({ x: 120, y: 840 });
  });

  it("上下都放不下时进入选区内部底边", () => {
    const region: Region = { x: 100, y: 40, width: 400, height: 1000 };
    expect(placeActionBar(region, bar, dualMonitors)).toEqual({ x: 120, y: 976 });
  });

  it("水平方向夹取在选区所在屏幕内", () => {
    const region: Region = { x: 1800, y: 100, width: 100, height: 300 };
    const placed = placeActionBar(region, bar, dualMonitors);
    expect(placed.x).toBe(1920 - 8 - bar.width);
    expect(placed.y).toBe(408);
  });

  it("选区在左屏时结果仍在左屏", () => {
    const region: Region = { x: -1800, y: 100, width: 400, height: 300 };
    const placed = placeActionBar(region, bar, dualMonitors);
    expect(placed.x).toBe(-1780);
    expect(placed.y).toBe(408);
  });

  it("单屏靠近右下角时上翻并夹取", () => {
    const monitor: Region = { x: 0, y: 0, width: 800, height: 600 };
    const placed = placeActionBar({ x: 700, y: 500, width: 90, height: 90 }, { width: 200, height: 40 }, [monitor]);
    expect(placed).toEqual({ x: 592, y: 452 });
  });
});

describe("dragIntent", () => {
  const region: Region = { x: 100, y: 100, width: 200, height: 100 };

  it("没有选区时按下开始新选区", () => {
    expect(dragIntent(null, { x: 10, y: 10 }, false)).toBe("new");
  });

  it("选区内按下（含边界）为移动", () => {
    expect(dragIntent(region, { x: 150, y: 150 }, false)).toBe("move");
    expect(dragIntent(region, { x: 100, y: 200 }, false)).toBe("move");
    expect(dragIntent(region, { x: 300, y: 100 }, false)).toBe("move");
  });

  it("选区外按下重新框选", () => {
    expect(dragIntent(region, { x: 50, y: 50 }, false)).toBe("new");
    expect(dragIntent(region, { x: 301, y: 150 }, false)).toBe("new");
  });

  it("移动模式下选区外按下忽略", () => {
    expect(dragIntent(region, { x: 50, y: 50 }, true)).toBeNull();
    expect(dragIntent(null, { x: 50, y: 50 }, true)).toBeNull();
  });
});
